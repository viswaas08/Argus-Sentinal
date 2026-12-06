from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw


def draw_argus_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = max(1, int(size * 0.06))
    w, h = size, size

    # Outer dark-navy rounded shield / badge
    shield = [
        (w // 2, pad),
        (w - pad, int(h * 0.24)),
        (w - pad, int(h * 0.56)),
        (w // 2, h - pad),
        (pad, int(h * 0.56)),
        (pad, int(h * 0.24)),
    ]
    draw.polygon(shield, fill=(11, 17, 32, 255), outline=(6, 182, 212, 255))

    # Inner cyan sentinel core
    inner_pad = max(2, int(size * 0.22))
    cx, cy = w // 2, int(h * 0.48)
    r_outer = max(2, int((w - inner_pad * 2) * 0.36))
    r_inner = max(1, int(r_outer * 0.45))
    draw.ellipse(
        (cx - r_outer, cy - r_outer, cx + r_outer, cy + r_outer),
        outline=(34, 211, 238, 255),
        width=max(1, size // 16),
    )
    draw.ellipse(
        (cx - r_inner, cy - r_inner, cx + r_inner, cy + r_inner),
        fill=(34, 211, 238, 255),
    )
    return img


def main() -> None:
    icons_dir = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)

    base = draw_argus_icon(512)
    base.save(icons_dir / "icon.png", format="PNG")
    base.resize((32, 32), Image.Resampling.LANCZOS).save(icons_dir / "32x32.png", format="PNG")
    base.resize((128, 128), Image.Resampling.LANCZOS).save(icons_dir / "128x128.png", format="PNG")
    base.resize((256, 256), Image.Resampling.LANCZOS).save(icons_dir / "128x128@2x.png", format="PNG")

    ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    base.save(icons_dir / "icon.ico", format="ICO", sizes=ico_sizes)
    print(f"Generated Tauri icons in {icons_dir}")


if __name__ == "__main__":
    main()
