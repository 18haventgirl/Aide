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
BRANCH = "feature/aide-personal-agent"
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
    pdf.setTitle("Aide | 有长期记忆的个人 AI 助理")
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
    text(left + 81, 59, "有长期记忆的个人 AI 助理", 15.5, color=NAVY, strong=True)
    text(right, 56, "18haventgirl  /  Aide     ·     v3.0", 9.5, align="right", color=QUIET, link=HOME)
    text(left, 87, "每天只有 45 分钟，周五前怎样准备好一场项目分享？", 14, color=NAVY, strong=True)
    text(left, 108, "React 19    /    TypeScript    /    FastAPI    /    SQLite    /    WebSocket    /    Agents SDK    /    MCP",
         9.1, color=BLUE, strong=True)

    shot = ImageReader(str(ROOT / "docs/assets/assistant/today.png"))
    w, h = shot.getSize()
    picture_height = (right - left) * h / w
    if picture_height > 356:
        raise ValueError("Use the desktop Today screenshot")
    pdf.drawImage(shot, left, height - 126 - picture_height, right - left, picture_height)
    pdf.setStrokeColor(HexColor(LINE))
    pdf.setLineWidth(.5)
    pdf.rect(left, height - 126 - picture_height, right - left, picture_height, stroke=1)
    text(left, 496, "浏览器实测  /  选用个人习惯，把 75 分钟的任务排进两天，今天先写提纲、准备案例。", 8.7, color=QUIET)

    sections = [
        ("01", "长期记忆", "跨会话保存偏好和目标。用户点选后，服务端核对归属、状态和版本。",
         "从习惯提取可用时段，单独填入计划。对话可流式生成、取消，记忆原文按次授权。"),
        ("02", "规划与执行", "模型拆解目标，服务端校验步骤、避开时间冲突并给出预览。",
         "确认后用 SQLite 事务写入待办。重复确认不新增副本，改期保留已完成步骤，交付时同步保存笔记。"),
        ("03", "验证与恢复", "用真实模型走通 3 次请求，核验 3 条待办、1 项完成、1 篇笔记。",
         "用虚构账号复测并发提交、过期预览和失败回滚。干净安装后恢复备份，核对数据和旧会话失效。"),
    ]
    for index, (num, title, first, second) in enumerate(sections):
        top = 529 + 62 * index
        rule(top - 18)
        text(left, top, num, 10.3, strong=True, color=BLUE)
        text(left + 23, top, title, 10.7, strong=True, color=NAVY)
        text(left + 92, top, first, 10.2, color=TEXT)
        text(left + 23, top + 22, second, 9.4, color=QUIET)

    rule(696)
    text(left, 716, "结果来自虚构数据和单次网关抽测。执行范围限于应用内待办和笔记。", 9.0, color=QUIET)
    text(left, 747, "查看源码与演示", 13.3, strong=True, color=NAVY)
    text(left, 769, "GitHub 项目", 10, color=BLUE, strong=True, link=HOME)
    text(left + 96, 769, "离线演示 ZIP", 10, color=BLUE, strong=True, link=DEMO)
    text(left + 196, 769, "评测与复现", 10, color=BLUE, strong=True, link=QUALITY)
    text(left, 792, "github.com/18haventgirl/Aide/tree/feature/aide-personal-agent", 9.4, color=QUIET, link=HOME)

    size = 111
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
