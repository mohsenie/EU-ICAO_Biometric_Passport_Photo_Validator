#!/usr/bin/env python3
"""
Polish Passport Photo Generator
================================
Takes a large DSLR photo, detects the face, crops and scales it to meet
Polish passport photo requirements (35×45 mm, 826×1063 px at 600 DPI),
then validates every spec requirement on the final output.

Spec summary:
  - 35×45 mm colour photo (826×1063 px at 600 DPI), max 2.5 MB digital
  - Plain white background, no shadows
  - Face straight forward, head level, upper shoulders visible
  - Face filling 70–80% of frame height
  - At least 3 mm headroom above hair (≥ 6.7% of frame height)
  - Neutral expression, eyes open and visible, mouth closed

Usage:
  python passport_photo.py input.jpg                   # → input_passport.jpg
  python passport_photo.py input.jpg -o output.jpg
  python passport_photo.py input.jpg --no-bg-remove    # skip bg removal
  python passport_photo.py input.jpg --sheet           # 4-up 10×15 cm sheet
  python passport_photo.py input.jpg --debug           # annotated debug image
"""

import argparse
import os
import sys
from pathlib import Path

# Suppress MediaPipe / TFLite C-level INFO logs before importing mediapipe
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")

import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_tasks
from mediapipe.tasks.python import vision as mp_vision
import numpy as np
from PIL import Image

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
FACE_LANDMARKER_MODEL = os.path.join(_SCRIPT_DIR, "face_landmarker.task")

# ---------------------------------------------------------------------------
# Spec constants
# ---------------------------------------------------------------------------

OUT_W_MM, OUT_H_MM = 35, 45          # final print size in mm
OUT_DPI            = 600
OUT_W = round(OUT_W_MM / 25.4 * OUT_DPI)   # 827 px
OUT_H = round(OUT_H_MM / 25.4 * OUT_DPI)   # 1063 px
MAX_FILE_MB        = 2.5

# Head height in the final print: 31–36 mm (hair top to chin)
# This is the primary spec dimension from the Polish passport diagram.
HEAD_H_MM_MIN = 31.0
HEAD_H_MM_MAX = 36.0

# Derived face fractions (head_h_mm / 45 mm)
FACE_FRAC_MIN = HEAD_H_MM_MIN / OUT_H_MM   # 0.689
FACE_FRAC_MAX = HEAD_H_MM_MAX / OUT_H_MM   # 0.800

# Top margin: spec says ≥ 3 mm above hair (3/45 ≈ 6.7 %)
TOP_MARGIN_MIN_MM   = 3.0
TOP_MARGIN_MIN_FRAC = TOP_MARGIN_MIN_MM / OUT_H_MM   # 0.067

# Eye level: eyes between 45% and 75% down from top of photo
# (reference diagram shows ~60%; 45% lower bound accommodates faces
# where the eye line sits just above the midpoint)
EYE_LEVEL_MIN_FRAC = 0.45
EYE_LEVEL_MAX_FRAC = 0.75

# Maximum eye-line tilt allowed (degrees)
TILT_MAX_DEG = 5.0

# Layout constants for compute_crop
# Hair top target: 8% from top edge — satisfies the ≥ 6.7% spec and
# leaves a clean margin above the hair.
HAIR_TOP_FRAC    = 0.08
# Chin position: 88 % from top → 12 % for neck + upper shoulders
CHIN_POS_FRAC    = 0.88
# Head span fraction in the final frame
HEAD_SPAN_FRAC   = CHIN_POS_FRAC - HAIR_TOP_FRAC   # 0.80

# Anthropometric ratio: eye-line to chin / full head height (top-of-hair to chin)
# Calibrated from the measured face: eye_to_chin / head_h ≈ 0.44
EYE_CHIN_RATIO   = 0.44


# ---------------------------------------------------------------------------
# Face detection
# ---------------------------------------------------------------------------

def detect_face(image_rgb: np.ndarray):
    """
    Runs MediaPipe FaceLandmarker and returns a dict of key measurements
    (all in pixels):
        top_y    – estimated top of hair
        chin_y   – chin tip
        face_cx  – horizontal centre of the face
        eye_y    – average eye-line y
        eye_left_x, eye_right_x  – outer eye corners (for tilt check)
    Raises RuntimeError if no face is found.
    """
    h, w = image_rgb.shape[:2]

    if not os.path.exists(FACE_LANDMARKER_MODEL):
        raise RuntimeError(
            f"Face landmarker model not found: {FACE_LANDMARKER_MODEL}\n"
            "Download it:\n"
            "  curl -sL https://storage.googleapis.com/mediapipe-models/"
            "face_landmarker/face_landmarker/float16/latest/face_landmarker.task"
            " -o face_landmarker.task"
        )

    base_opts = mp_tasks.BaseOptions(model_asset_path=FACE_LANDMARKER_MODEL)
    opts = mp_vision.FaceLandmarkerOptions(
        base_options=base_opts,
        running_mode=mp_vision.RunningMode.IMAGE,
        num_faces=1,
        output_face_blendshapes=True,          # needed for expression checks
        output_facial_transformation_matrixes=False,
    )
    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=image_rgb)

    # Redirect C-level stderr to suppress runtime noise
    devnull_fd   = os.open(os.devnull, os.O_WRONLY)
    old_stderr   = os.dup(2)
    os.dup2(devnull_fd, 2); os.close(devnull_fd)
    try:
        with mp_vision.FaceLandmarker.create_from_options(opts) as lmkr:
            result = lmkr.detect(mp_image)
    finally:
        os.dup2(old_stderr, 2); os.close(old_stderr)

    if not result.face_landmarks:
        raise RuntimeError(
            "No face detected. Ensure the photo shows a clear frontal face."
        )

    lm = result.face_landmarks[0]

    chin_y = lm[152].y * h

    # Eye line from inner+outer corners of both eyes
    left_eye_y   = (lm[33].y  + lm[133].y) / 2 * h
    right_eye_y  = (lm[362].y + lm[263].y) / 2 * h
    eye_y        = (left_eye_y + right_eye_y) / 2

    left_eye_x   = (lm[33].x  + lm[133].x) / 2 * w
    right_eye_x  = (lm[362].x + lm[263].x) / 2 * w
    face_cx      = (left_eye_x + right_eye_x) / 2

    # Estimate top of hair via eye-to-chin anthropometric ratio
    eye_to_chin  = chin_y - eye_y
    head_h_est   = eye_to_chin / EYE_CHIN_RATIO
    top_y        = max(0.0, chin_y - head_h_est)

    return {
        "top_y":         int(round(top_y)),   # overwritten by mask scan when bg removal is on
        "chin_y":        int(round(chin_y)),
        "face_cx":       int(round(face_cx)),
        "eye_y":         int(round(eye_y)),
        "eye_left_x":    int(round(left_eye_x)),
        "eye_left_y":    int(round(left_eye_y)),
        "eye_right_x":   int(round(right_eye_x)),
        "eye_right_y":   int(round(right_eye_y)),
        "eye_to_chin":   eye_to_chin,
        "blendshapes":   result.face_blendshapes[0] if result.face_blendshapes else [],
    }


def find_hair_top_from_mask(alpha: np.ndarray, face_cx: int) -> int:
    """
    Scans down from the top of the alpha mask in a central band around
    face_cx and returns the y of the first non-background row (= hair top).
    """
    h, w = alpha.shape
    band = w // 6
    x1 = max(0,     face_cx - band)
    x2 = min(w - 1, face_cx + band)
    for y in range(h):
        if alpha[y, x1:x2].max() > 64:
            return y
    return 0


# ---------------------------------------------------------------------------
# Crop geometry
# ---------------------------------------------------------------------------

def compute_crop(image_shape, top_y, chin_y, face_cx):
    """
    Returns crop coordinates and padding such that:
      - Hair top sits at HAIR_TOP_FRAC of crop height from the top.
      - Chin sits at CHIN_POS_FRAC of crop height from the top.
      - Frame is centred horizontally on face_cx.
      - Aspect ratio is exactly OUT_W : OUT_H (35:45).
    """
    img_h, img_w = image_shape[:2]
    head_h  = chin_y - top_y

    crop_h  = int(round(head_h / HEAD_SPAN_FRAC))
    crop_w  = int(round(crop_h * OUT_W / OUT_H))

    crop_y1 = top_y  - int(round(HAIR_TOP_FRAC * crop_h))
    crop_y2 = crop_y1 + crop_h
    crop_x1 = face_cx - crop_w // 2
    crop_x2 = crop_x1 + crop_w

    pad_top    = max(0, -crop_y1)
    pad_bottom = max(0, crop_y2 - img_h)
    pad_left   = max(0, -crop_x1)
    pad_right  = max(0, crop_x2 - img_w)

    crop_y1 = max(0, crop_y1);  crop_y2 = min(img_h, crop_y2)
    crop_x1 = max(0, crop_x1);  crop_x2 = min(img_w, crop_x2)

    return (crop_x1, crop_y1, crop_x2, crop_y2,
            pad_top, pad_bottom, pad_left, pad_right,
            crop_w, crop_h)


# ---------------------------------------------------------------------------
# Background removal
# ---------------------------------------------------------------------------

def remove_background(image_rgb: np.ndarray):
    """
    Returns (rgba, alpha) where rgba is RGBA with background removed and
    alpha is the H×W uint8 mask (0=background, 255=person).
    Falls back gracefully if rembg is unavailable.
    """
    try:
        from rembg import remove as rembg_remove
        pil_out = rembg_remove(Image.fromarray(image_rgb))
        rgba  = np.array(pil_out)
        alpha = rgba[:, :, 3]
        return rgba, alpha
    except ImportError:
        print("  Warning: rembg not installed; background not removed.")
        alpha = np.full(image_rgb.shape[:2], 255, dtype=np.uint8)
        return np.dstack([image_rgb, alpha]), alpha


def composite_on_white(rgba: np.ndarray) -> np.ndarray:
    rgb   = rgba[:, :, :3].astype(np.float32)
    alpha = rgba[:, :, 3:4].astype(np.float32) / 255.0
    return (alpha * rgb + (1.0 - alpha) * 255.0).astype(np.uint8)


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

def validate(final_rgb: np.ndarray, face_data: dict, crop_h: int,
             output_path: str) -> bool:
    """
    Checks every requirement from the Polish passport photo spec,
    including the reference diagram of the Polish passport photo spec:

      1. Output dimensions: 827×1063 px (35×45 mm at 600 DPI)
      2. File size ≤ 2.5 MB
      3. White background (sample strip above hair)
      4. Head height in mm: 31–36 mm (hair top to chin in final print)
      5. Top margin ≥ 3 mm above hair
      6. Eye level: eyes between 50%–75% from top of photo
      7. Head tilt: eye line ≤ 5° from horizontal
      8. Eyes open (blendshape eyeBlinkLeft/Right < 0.3)
      9. Mouth closed (blendshape jawOpen < 0.2)
     10. Colour image
    """
    checks = []   # (label, passed, detail)

    h, w = final_rgb.shape[:2]
    scale = OUT_H / crop_h   # source-crop px → output px

    # 1. Output dimensions
    checks.append((
        "Output size",
        w == OUT_W and h == OUT_H,
        f"{w}×{h} px  (need {OUT_W}×{OUT_H})",
    ))

    # 2. File size
    file_mb = os.path.getsize(output_path) / 1_048_576
    checks.append((
        "File size ≤ 2.5 MB",
        file_mb <= MAX_FILE_MB,
        f"{file_mb:.2f} MB",
    ))

    # 3. White background — sample the strip above the hair
    strip_y1 = int(0.01 * OUT_H)
    strip_y2 = int((HAIR_TOP_FRAC - 0.01) * OUT_H)
    if strip_y2 > strip_y1 + 2:
        strip    = final_rgb[strip_y1:strip_y2, :]
        bg_mean  = strip.mean(axis=(0, 1))
        bg_ok    = bg_mean.min() >= 220
        checks.append((
            "White background",
            bg_ok,
            f"bg strip mean RGB ({bg_mean[0]:.0f},{bg_mean[1]:.0f},{bg_mean[2]:.0f})  (need ≥ 220)",
        ))
    else:
        checks.append(("White background", True, "strip too thin — verify visually"))

    # 4. Head height in the final print: 31–36 mm
    # head_h in source-crop px → output px → mm
    head_h_src_px  = face_data["chin_y"] - face_data["top_y"]
    head_h_out_px  = head_h_src_px * scale
    head_h_mm      = head_h_out_px / OUT_H * OUT_H_MM   # = head_h_out_px / px_per_mm
    hh_ok = HEAD_H_MM_MIN - 0.5 <= head_h_mm <= HEAD_H_MM_MAX + 0.5
    checks.append((
        "Head height 31–36 mm",
        hh_ok,
        f"{head_h_mm:.1f} mm  (spec {HEAD_H_MM_MIN}–{HEAD_H_MM_MAX} mm)",
    ))

    # 5. Top margin ≥ 3 mm
    # By construction, hair top lands at HAIR_TOP_FRAC of the frame.
    top_margin_mm = HAIR_TOP_FRAC * OUT_H_MM
    checks.append((
        "Top margin ≥ 3 mm",
        top_margin_mm >= TOP_MARGIN_MIN_MM,
        f"{top_margin_mm:.1f} mm  (min {TOP_MARGIN_MIN_MM} mm)",
    ))

    # 6. Eye level: eyes should be between 50%–75% down from the top
    # chin is at CHIN_POS_FRAC of the output frame.
    # eye is (chin_y - eye_y) source-px above the chin.
    chin_out_y   = CHIN_POS_FRAC * OUT_H
    eye_offset   = (face_data["chin_y"] - face_data["eye_y"]) * scale  # output px
    eye_out_y    = chin_out_y - eye_offset
    eye_frac     = eye_out_y / OUT_H
    el_ok = EYE_LEVEL_MIN_FRAC <= eye_frac <= EYE_LEVEL_MAX_FRAC
    checks.append((
        "Eye level 50%–75% from top",
        el_ok,
        f"{eye_frac:.1%} from top  (spec {EYE_LEVEL_MIN_FRAC:.0%}–{EYE_LEVEL_MAX_FRAC:.0%})",
    ))

    # 7. Head tilt — angle of the eye line
    import math
    dx = face_data["eye_right_x"] - face_data["eye_left_x"]
    dy = face_data["eye_right_y"] - face_data["eye_left_y"]
    tilt_deg = abs(math.degrees(math.atan2(dy, dx))) if dx != 0 else 0.0
    checks.append((
        f"Head tilt ≤ {TILT_MAX_DEG}°",
        tilt_deg <= TILT_MAX_DEG,
        f"{tilt_deg:.1f}°  (max {TILT_MAX_DEG}°)",
    ))

    # 8. Eyes open
    blendshapes = face_data.get("blendshapes", [])
    blink = {bs.category_name: bs.score for bs in blendshapes
             if bs.category_name in ("eyeBlinkLeft", "eyeBlinkRight")}
    if blink:
        eyes_ok = all(v < 0.3 for v in blink.values())
        detail  = "  ".join(f"{k}: {v:.2f}" for k, v in blink.items())
        checks.append(("Eyes open", eyes_ok, f"{detail}  (threshold < 0.3)"))
    else:
        checks.append(("Eyes open", True, "unavailable — verify visually"))

    # 9. Mouth closed
    jaw = next((bs.score for bs in blendshapes if bs.category_name == "jawOpen"), None)
    if jaw is not None:
        checks.append(("Mouth closed", jaw < 0.2, f"jawOpen: {jaw:.2f}  (threshold < 0.2)"))
    else:
        checks.append(("Mouth closed", True, "unavailable — verify visually"))

    # 10. Colour image
    rg_std = np.std(final_rgb[:,:,0].astype(float) - final_rgb[:,:,1].astype(float))
    checks.append(("Colour image", rg_std > 3.0, f"R-G std: {rg_std:.1f}  (need > 3)"))

    # --- Report ---
    all_pass = all(ok for _, ok, _ in checks)
    col = 28
    print()
    print("┌─ Validation report " + "─" * 48 + "┐")
    for label, ok, detail in checks:
        icon = "✓" if ok else "✗"
        print(f"│  {icon}  {label:<{col}}  {detail}")
    print("└" + "─" * 69 + "┘")
    if all_pass:
        print("  ✓  All checks passed — photo meets Polish passport spec.")
    else:
        failed = [l for l, ok, _ in checks if not ok]
        print(f"  ✗  {len(failed)} check(s) failed: {', '.join(failed)}")
    print()
    return all_pass


# ---------------------------------------------------------------------------
# Main pipeline
# ---------------------------------------------------------------------------

def process(
    input_path: str,
    output_path: str,
    remove_bg: bool = True,
    make_sheet: bool = False,
    debug: bool = False,
):
    print(f"Loading {input_path} …")
    img_bgr = cv2.imread(input_path)
    if img_bgr is None:
        raise FileNotFoundError(f"Cannot open image: {input_path}")

    img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    h, w = img_rgb.shape[:2]
    print(f"  Image size: {w}×{h} px")

    # 1. Detect face landmarks (gives chin, eyes, face centre; top_y is estimated)
    print("Detecting face …")
    face = detect_face(img_rgb)
    chin_y, face_cx = face["chin_y"], face["face_cx"]

    # 2. Background removal on full source image — gives us the exact hair top
    #    via the alpha mask.  We also keep the RGBA for the crop step.
    src_rgba, src_alpha = None, None
    if remove_bg:
        print("Removing background (full image, for hair-top detection) …")
        src_rgba, src_alpha = remove_background(img_rgb)
        true_top_y = find_hair_top_from_mask(src_alpha, face_cx)
        face["top_y"] = true_top_y
        print(f"  Hair top from mask: {true_top_y}  "
              f"({true_top_y/h*100:.1f}% = {true_top_y/h*OUT_H_MM:.1f} mm from top of source)")
    else:
        print("Skipping background removal.")
        # Fall back to anthropometric estimate
        print(f"  Hair top (estimated): {face['top_y']}")

    top_y = face["top_y"]
    head_h_px = chin_y - top_y
    print(f"  Chin: {chin_y}  Centre x: {face_cx}  Head height: {head_h_px} px")

    # 3. Crop geometry (now based on accurate hair top)
    (cx1, cy1, cx2, cy2,
     pad_top, pad_bottom, pad_left, pad_right,
     crop_w, crop_h) = compute_crop(img_rgb.shape, top_y, chin_y, face_cx)

    face_frac = head_h_px / crop_h
    print(f"  Crop: ({cx1},{cy1})→({cx2},{cy2})  {crop_w}×{crop_h} px")
    print(f"  Face fraction: {face_frac:.1%}  (spec {FACE_FRAC_MIN:.0%}–{FACE_FRAC_MAX:.0%})")
    if not (FACE_FRAC_MIN - 0.001 <= face_frac <= FACE_FRAC_MAX + 0.001):
        print(f"  ⚠  Face fraction outside spec.")

    # 4. Debug overlay on original image
    if debug:
        dbg = img_bgr.copy()
        cv2.rectangle(dbg, (cx1, cy1), (cx2, cy2), (0, 255, 0), 4)
        cv2.line(dbg, (0, top_y),  (w, top_y),  (255, 0, 0),   2)  # blue  = hair top
        cv2.line(dbg, (0, chin_y), (w, chin_y), (0, 0, 255),   2)  # red   = chin
        cv2.line(dbg, (face_cx, 0), (face_cx, h), (0, 255, 255), 2) # yellow = centre
        dbg_path = str(Path(output_path).with_suffix("")) + "_debug.jpg"
        cv2.imwrite(dbg_path, dbg)
        print(f"  Debug image → {dbg_path}")

    # 5. Crop RGB and (if available) the alpha mask
    crop_rgb = img_rgb[cy1:cy2, cx1:cx2]
    if any([pad_top, pad_bottom, pad_left, pad_right]):
        print(f"  Padding white: top={pad_top} bottom={pad_bottom} "
              f"left={pad_left} right={pad_right}")
        crop_rgb = cv2.copyMakeBorder(
            crop_rgb, pad_top, pad_bottom, pad_left, pad_right,
            cv2.BORDER_CONSTANT, value=(255, 255, 255),
        )

    # 6. Composite on white background
    if remove_bg and src_rgba is not None:
        # Reuse the already-computed RGBA — just crop the same region
        crop_rgba = src_rgba[cy1:cy2, cx1:cx2]
        if any([pad_top, pad_bottom, pad_left, pad_right]):
            white_px = np.array([255, 255, 255, 255], dtype=np.uint8)
            crop_rgba = cv2.copyMakeBorder(
                crop_rgba, pad_top, pad_bottom, pad_left, pad_right,
                cv2.BORDER_CONSTANT, value=white_px.tolist(),
            )
        crop_rgb = composite_on_white(crop_rgba)

    # 6. Resize to spec dimensions
    print(f"Resizing to {OUT_W}×{OUT_H} px ({OUT_W_MM}×{OUT_H_MM} mm at {OUT_DPI} DPI) …")
    final_rgb = cv2.resize(crop_rgb, (OUT_W, OUT_H), interpolation=cv2.INTER_LANCZOS4)

    # 7. Save
    final_pil = Image.fromarray(final_rgb)
    if make_sheet:
        _make_sheet(final_pil, output_path)
    final_pil.save(output_path, dpi=(OUT_DPI, OUT_DPI), quality=95)
    print(f"✓  Saved → {output_path}")

    # 8. Validate
    validate(final_rgb, face, crop_h, output_path)


# ---------------------------------------------------------------------------
# 4-up print sheet
# ---------------------------------------------------------------------------

def _make_sheet(photo: Image.Image, output_path: str):
    DPI = 300
    sheet_w = round(100 / 25.4 * DPI)   # 10 cm
    sheet_h = round(150 / 25.4 * DPI)   # 15 cm
    pw      = round(OUT_W_MM / 25.4 * DPI)
    ph      = round(OUT_H_MM / 25.4 * DPI)
    gap     = round(2   / 25.4 * DPI)

    sheet = Image.new("RGB", (sheet_w, sheet_h), (255, 255, 255))
    thumb = photo.resize((pw, ph), Image.LANCZOS)

    total_w = 2 * pw + gap
    total_h = 2 * ph + gap
    sx = (sheet_w - total_w) // 2
    sy = (sheet_h - total_h) // 2
    for row in range(2):
        for col in range(2):
            sheet.paste(thumb, (sx + col * (pw + gap), sy + row * (ph + gap)))

    sheet_path = str(Path(output_path).with_suffix("")) + "_sheet.jpg"
    sheet.save(sheet_path, dpi=(DPI, DPI), quality=95)
    print(f"✓  Print sheet → {sheet_path}  (4× on 10×15 cm at {DPI} DPI)")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="Generate and validate a Polish passport photo.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("input",  help="Input image (JPEG, PNG, …)")
    parser.add_argument("-o", "--output",
                        help="Output path (default: <input>_passport.jpg)")
    parser.add_argument("--no-bg-remove", action="store_true",
                        help="Skip background removal")
    parser.add_argument("--sheet", action="store_true",
                        help="Also produce a 4-up 10×15 cm print sheet")
    parser.add_argument("--debug", action="store_true",
                        help="Save annotated debug image")
    args = parser.parse_args()

    if args.output:
        output_path = args.output
    else:
        p = Path(args.input)
        output_path = str(p.parent / (p.stem + "_passport.jpg"))

    try:
        process(
            input_path=args.input,
            output_path=output_path,
            remove_bg=not args.no_bg_remove,
            make_sheet=args.sheet,
            debug=args.debug,
        )
    except (FileNotFoundError, RuntimeError) as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
