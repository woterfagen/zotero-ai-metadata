"""Generate the plugin icons (96px source, exported at 96 and 48 px)."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def make_icon(size: int) -> Image.Image:
    scale = 4
    n = size * scale
    image = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    radius = int(20 * scale * size / 96)
    # Vertical blue gradient inside a rounded mask.
    gradient = Image.new("RGBA", (n, n))
    gdraw = ImageDraw.Draw(gradient)
    top, bottom = (22, 58, 107), (45, 108, 223)
    for y in range(n):
        t = y / max(1, n - 1)
        color = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,)
        gdraw.line([(0, y), (n, y)], fill=color)
    mask = Image.new("L", (n, n), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, n - 1, n - 1], radius=radius, fill=255)
    image.paste(gradient, (0, 0), mask)

    font_path = Path("C:/Windows/Fonts/arialbd.ttf")
    font = ImageFont.truetype(str(font_path), int(42 * scale * size / 96)) if font_path.exists() else ImageFont.load_default()
    text = "AI"
    box = draw.textbbox((0, 0), text, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    draw.text(((n - tw) / 2 - box[0], (n - th) / 2 - box[1] - 2 * scale), text, font=font, fill=(255, 255, 255, 255))

    # Small golden spark in the upper right corner.
    cx, cy = int(n * 0.76), int(n * 0.25)
    spark = int(n * 0.085)
    draw.polygon(
        [(cx, cy - spark), (cx + spark * 0.28, cy - spark * 0.28), (cx + spark, cy),
         (cx + spark * 0.28, cy + spark * 0.28), (cx, cy + spark),
         (cx - spark * 0.28, cy + spark * 0.28), (cx - spark, cy),
         (cx - spark * 0.28, cy - spark * 0.28)],
        fill=(255, 208, 72, 255),
    )
    return image.resize((size, size), Image.LANCZOS)


def main() -> None:
    out = Path(__file__).resolve().parent.parent / "content" / "icons"
    out.mkdir(parents=True, exist_ok=True)
    make_icon(96).save(out / "icon96.png")
    make_icon(48).save(out / "icon48.png")
    print("icons written to", out)


if __name__ == "__main__":
    main()
