#!/usr/bin/env python3
"""Oktanote Markdown dosyalarını PDF'e çevirir (Türkçe destekli).

Kullanım: python3 tools/md2pdf.py girdi.md cikti.pdf [başlık]
Bağımlılıklar: pip install fpdf2 markdown
"""
import sys
import re
import html as html_mod
from pathlib import Path

from fpdf import FPDF
from fpdf.fonts import TextStyle
import markdown

FONT_DIR = "/usr/share/fonts/truetype/dejavu"


class Pdf(FPDF):
    def header(self):
        if self.page_no() == 1:
            return
        self.set_font("DejaVu", "", 8)
        self.set_text_color(120, 120, 120)
        self.cell(0, 6, "Oktanote — İnceleme & Yapılacaklar", new_x="LMARGIN", new_y="NEXT")
        self.set_draw_color(220, 220, 220)
        self.line(self.l_margin, self.get_y() - 1, self.w - self.r_margin, self.get_y() - 1)
        self.ln(3)

    def footer(self):
        self.set_y(-12)
        self.set_font("DejaVu", "", 8)
        self.set_text_color(140, 140, 140)
        self.cell(0, 8, f"Sayfa {self.page_no()}/{{nb}}", align="C")


def preprocess(md_text: str) -> str:
    """write_html'in desteklemediği yapıları güvenli biçimlere çevir."""
    def code_block(m):
        body = html_mod.escape(m.group(1).rstrip("\n"))
        lines = body.split("\n")
        return "\n\n" + "\n".join(
            f"<font face='DejaVuMono' size='8.5'>{l}</font><br/>" for l in lines
        ) + "\n\n"

    md_text = re.sub(r"```[a-zA-Z]*\n(.*?)```", code_block, md_text, flags=re.S)
    md_text = re.sub(r"<!--.*?-->", "", md_text, flags=re.S)
    # DejaVu'da olmayan emoji/sembolleri temizle (kırmızı kutu çıkmasın)
    md_text = re.sub(
        r"[\U0001F000-\U0001FFFF\uFE0F\u200D\u2696\u26A0\u2705\u274C\u2753\u2B50\u2B55\u26A1\u26A7]",
        "",
        md_text,
    )
    return md_text


def md_to_html(md_text: str) -> str:
    md_text = preprocess(md_text)
    body = markdown.markdown(
        md_text,
        extensions=["tables", "fenced_code", "sane_lists"],
        output_format="html5",
    )
    # Desteklenmeyen pre blokları -> code
    body = re.sub(r"<pre[^>]*>(.*?)</pre>", r"<code>\1</code>", body, flags=re.S)
    # thead/tbody etiketleri fpdf2'de yok -> kaldır (th kalır: fpd2 kalın+ortalar)
    body = re.sub(r"</?(thead|tbody)>", "", body)
    # fpdf2 2.9: <td>/<th> içinde iç içe işaretleme desteklenmiyor (tek metin
    # koşulu var) -> hücre içeriğini düz metne çevir
    def flatten_cell(m):
        open_tag, inner, close = m.group(1), m.group(2), m.group(3)
        text = html_mod.unescape(re.sub(r"<[^>]+>", "", inner))
        return open_tag + html_mod.escape(text) + close

    body = re.sub(r"(<(?:td|th)(?:\s[^>]*)?>)(.*?)(</(?:td|th)>)",
                  flatten_cell, body, flags=re.S)
    # PDF kendi başlık bloğunu bastığı için ilk h1'i kaldır
    body = re.sub(r"^<h1[^>]*>.*?</h1>", "", body, count=1, flags=re.S)
    return body


def build(md_path: Path, pdf_path: Path, title: str):
    md_text = md_path.read_text(encoding="utf-8")
    html_body = md_to_html(md_text)

    pdf = Pdf(orientation="P", unit="mm", format="A4")
    pdf.set_margins(16, 16, 16)
    pdf.set_auto_page_break(True, margin=16)
    pdf.add_font("DejaVu", "", f"{FONT_DIR}/DejaVuSans.ttf")
    pdf.add_font("DejaVu", "B", f"{FONT_DIR}/DejaVuSans-Bold.ttf")
    pdf.add_font("DejaVuMono", "", f"{FONT_DIR}/DejaVuSansMono.ttf")
    pdf.add_font("DejaVuMono", "B", f"{FONT_DIR}/DejaVuSansMono-Bold.ttf")
    pdf.add_page()

    # Başlık bloğu
    pdf.set_font("DejaVu", "B", 18)
    pdf.set_text_color(15, 23, 42)
    pdf.multi_cell(0, 9, title)
    pdf.set_font("DejaVu", "", 9)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(0, 6, f"{md_path.name}  ·  14 Aralık 2026",
             new_x="LMARGIN", new_y="NEXT")
    pdf.set_draw_color(59, 130, 246)
    pdf.set_line_width(0.7)
    pdf.line(pdf.l_margin, pdf.get_y() + 1, pdf.w - pdf.r_margin, pdf.get_y() + 1)
    pdf.set_line_width(0.2)
    pdf.ln(6)

    ts = TextStyle
    tag_styles = {
        "p": ts(font_family="DejaVu", font_size_pt=9.5, color=(30, 41, 59),
                t_margin=0, b_margin=1.6),
        "h1": ts(font_family="DejaVu", font_style="B", font_size_pt=16,
                 color=(15, 23, 42), t_margin=6, b_margin=3),
        "h2": ts(font_family="DejaVu", font_style="B", font_size_pt=13,
                 color=(15, 23, 42), t_margin=7, b_margin=3),
        "h3": ts(font_family="DejaVu", font_style="B", font_size_pt=11,
                 color=(30, 64, 175), t_margin=5, b_margin=2),
        "h4": ts(font_family="DejaVu", font_style="B", font_size_pt=10,
                 color=(51, 65, 85), t_margin=4, b_margin=2),
        "ul": ts(font_family="DejaVu", font_size_pt=9.5, color=(30, 41, 59),
                 t_margin=0, b_margin=1.6),
        "ol": ts(font_family="DejaVu", font_size_pt=9.5, color=(30, 41, 59),
                 t_margin=0, b_margin=1.6),
        "li": ts(font_family="DejaVu", font_size_pt=9.5, color=(30, 41, 59),
                 t_margin=0, b_margin=1.2),
        "blockquote": ts(font_family="DejaVu", font_size_pt=9,
                         color=(71, 85, 105), t_margin=2, b_margin=2),
        "code": ts(font_family="DejaVuMono", font_size_pt=8.5, color=(15, 23, 42)),
        "pre": ts(font_family="DejaVuMono", font_size_pt=8.5, color=(15, 23, 42),
                  t_margin=1, b_margin=1),
        "a": ts(font_family="DejaVu", font_size_pt=9.5, color=(37, 99, 235)),
        "strong": ts(font_family="DejaVu", font_style="B", font_size_pt=9.5,
                     color=(15, 23, 42)),
        "em": ts(font_family="DejaVu", font_size_pt=9.5, color=(30, 41, 59)),
        "i": ts(font_family="DejaVu", font_size_pt=9.5, color=(30, 41, 59)),
    }
    pdf.write_html(
        html_body,
        font_family="DejaVu",
        tag_styles=tag_styles,
        ul_bullet_char="•",
    )
    pdf.output(str(pdf_path))
    print(f"OK -> {pdf_path} ({pdf_path.stat().st_size} bytes, {pdf.pages_count} sayfa)")


if __name__ == "__main__":
    src = Path(sys.argv[1])
    dst = Path(sys.argv[2])
    ttl = sys.argv[3] if len(sys.argv) > 3 else src.stem
    build(src, dst, ttl)
