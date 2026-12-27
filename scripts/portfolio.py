"""Render a one-page A4 project brief with ReportLab and two installed CJK fonts."""
import argparse
from pathlib import Path

from reportlab.graphics import renderPDF
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://github.com/18haventgirl/Aide"
BRANCH = "feature/aide-evidence-studio"
HOME = f"{REPO}/tree/{BRANCH}"
DEMO = f"{REPO}/raw/refs/heads/{BRANCH}/demo/Aide-demo.zip"
QUALITY = f"{REPO}/blob/{BRANCH}/docs/quality.md"
OUTPUT = ROOT / "output/pdf/Aide-portfolio.pdf"
BLUE, NAVY, TEXT, QUIET, LINE = "#2554EE", "#0D244A", "#243958", "#526580", "#CEDBF0"


def render(regular: Path, bold: Path):
    for name, path in (("Body", regular), ("Bold", bold)):
        pdfmetrics.registerFont(TTFont(name, str(path)))
    width, height = A4
    left, right = 35, width - 35
    OUTPUT.parent.mkdir(exist_ok=True, parents=True)
    pdf = Canvas(str(OUTPUT), pagesize=A4, invariant=True, pageCompression=True, lang="zh-CN")
    pdf.setTitle("Aide | 可核对来源的个人健康档案")
    pdf.setAuthor("18haventgirl")
    pdf.setSubject("React · TypeScript · FastAPI · SQLite · MCP")
    pdf.setFillColor(HexColor(BLUE))
    pdf.rect(left, height - 27, 25, 3, fill=1, stroke=0)

    def text(x, top, value, size=10.2, *, color=TEXT, strong=False, align="left", link=None, limit=right):
        font = "Bold" if strong else "Body"
        length = pdfmetrics.stringWidth(value, font, size)
        if align == "right":
            x -= length
        if x < left - .1 or x + length > limit + .1:
            raise ValueError(f"Line does not fit at {top}: {value}")
        pdf.setFillColor(HexColor(color))
        pdf.setFont(font, size)
        pdf.drawString(x, height - top, value)
        if link:
            pdf.linkURL(link, (x, height - top - 4, x + length, height - top + size), relative=0)

    def rule(top):
        pdf.setStrokeColor(HexColor(LINE))
        pdf.setLineWidth(.6)
        pdf.line(left, height - top, right, height - top)

    text(left, 60, "Aide", 27, color=NAVY, strong=True, link=HOME)
    text(left + 79, 59, "个人健康档案", 16, color=NAVY, strong=True)
    text(right, 56, "18haventgirl  /  Aide     ·     v2.0", 9.5, align="right", color=QUIET, link=HOME)
    text(left, 87, "复诊前，查清哪些是病历原文，哪些是自己后来补充的。", 14, color=NAVY, strong=True)
    text(left, 108, "React 19    /    TypeScript    /    Web Worker    /    FastAPI    /    SQLite    /    Agents SDK    /    MCP",
         9.1, color=BLUE, strong=True)

    shot = ImageReader(str(ROOT / "docs/assets/studio/overview.png"))
    w, h = shot.getSize()
    picture_height = (right - left) * h / w
    if picture_height > 344:
        raise ValueError("Use the desktop overview screenshot")
    pdf.drawImage(shot, left, height - 126 - picture_height, right - left, picture_height)
    pdf.setStrokeColor(HexColor(LINE))
    pdf.setLineWidth(.5)
    pdf.rect(left, height - 126 - picture_height, right - left, picture_height, stroke=1)
    text(left, 483, "实际界面  /  虚构样例中的 14 天测量与 3 次就诊。点击检索结果可查看原文和修订记录。", 8.4, color=QUIET)

    sections = [
        ("01", "本机检索", "用 RRF 融合中文 BM25 与字段匹配的结果，单独校验日期和数值。",
         "在 30 道字段检索题上，首条命中由 23 题增至 30 题。另用 24 份合成档案执行 336 项日期与数值校验。"),
        ("02", "引用追溯", "病历先核对再入档，按记录 ID、修订号与字段定位引用。",
         "就诊对比区分内容变化与单侧缺失。更正后刷新会移除旧引用，导出时区分原文、人工更正和个人记录。"),
        ("03", "服务交付", "账号隔离、可取消的流式对话、进程内 MCP 与独立备份恢复。",
         "默认无需模型密钥。工作流覆盖 8 类文档样例、浏览器操作、非 root 容器和新数据卷恢复。"),
    ]
    for index, (num, title, first, second) in enumerate(sections):
        top = 514 + 64 * index
        rule(top - 18)
        text(left, top, num, 10.3, strong=True, color=BLUE)
        text(left + 23, top, title, 10.7, strong=True, color=NAVY)
        text(left + 92, top, first, 10.2, color=TEXT)
        text(left + 23, top + 22, second, 9.4, color=QUIET)

    rule(690)
    text(left, 711, "指标来自公开的虚构开发样例，仅用于回归测试。项目不提供诊断或处方。", 9.0, color=QUIET)
    text(left, 747, "查看源码与演示", 13.3, strong=True, color=NAVY)
    text(left, 769, "GitHub 项目", 10, color=BLUE, strong=True, link=HOME)
    text(left + 96, 769, "离线演示 ZIP", 10, color=BLUE, strong=True, link=DEMO)
    text(left + 196, 769, "评测与复现", 10, color=BLUE, strong=True, link=QUALITY)
    text(left, 792, "github.com/18haventgirl/Aide/tree/feature/aide-evidence-studio", 9.4, color=QUIET, link=HOME)

    size = 116
    code = QrCodeWidget(HOME, barLevel="L", barWidth=size, barHeight=size, barBorder=4)
    drawing = Drawing(size, size)
    drawing.add(code)
    renderPDF.draw(drawing, pdf, right - size, height - 812)
    pdf.linkURL(HOME, (right - size, height - 812, right, height - 812 + size), relative=0)
    pdf.showPage()
    pdf.save()
    print(OUTPUT)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--regular", type=Path, default="C:/Windows/Fonts/msyh.ttc", help="CJK regular TTF/TTC")
    parser.add_argument("--bold", type=Path, default="C:/Windows/Fonts/msyhbd.ttc", help="CJK bold TTF/TTC")
    options = parser.parse_args()
    render(options.regular, options.bold)
