"""Extract explicitly labelled spans without any network traffic or model call."""

import re

from .extractor import ground_result
from .schema import FIELD_LABELS, ParserError, SourceLine

EXTRA = {
    "hospital": ("医院", "医院名称", "机构名称"),
    "department": ("就诊科室", "科别"),
    "visit_date": ("就诊时间", "门诊日期", "接诊日期"),
    "admission_date": ("入院时间",),
    "discharge_date": ("出院时间",),
    "chief_complaint": ("主 诉", "入院主诉"),
    "present_history": ("入院情况", "病情描述", "现病史及诊疗经过"),
    "past_history": ("既往病史",),
    "allergies": ("药物过敏史", "过敏情况"),
    "examination": ("检查", "体格检查", "查体", "辅助检查", "检查结果", "专科检查"),
    "diagnosis": ("诊断", "初步诊断", "门诊诊断", "临床诊断", "出院诊断"),
    "treatment": ("处理", "处理意见", "治疗", "诊疗经过", "用药", "治疗经过", "处置", "处方"),
    "discharge_advice": ("医嘱", "出院医嘱", "随访", "复诊安排", "随访安排", "出院建议"),
}
LABEL_TO_KEY = {label: key for key, canonical in FIELD_LABELS.items()
                for label in (canonical, *EXTRA.get(key, ()))}
LABELS = "|".join(re.escape(label) for label in sorted(LABEL_TO_KEY, key=len, reverse=True))
HEADING = re.compile(rf"(?:^|(?<=[\s|｜;；]))({LABELS}) *(?:[：:]\s*|\t[ ]*)")


def extract_local(lines: list[SourceLine]) -> dict:
    """No unlabeled continuation, guesses about missing content, or rewritten values."""
    fields, duplicates, spans = {}, set(), {}
    for line in lines:
        matches = list(HEADING.finditer(line.text))
        for index, match in enumerate(matches):
            key = LABEL_TO_KEY[match[1]]
            end = matches[index + 1].start() if index + 1 < len(matches) else len(line.text)
            value = line.text[match.end():end].strip(" \t|｜")
            if not value:
                continue
            if key in fields:
                if fields[key]["value"] != value:
                    duplicates.add(key)
                continue
            if len(value) > 4000:
                raise ParserError("单项内容超过 4000 字，请拆分后重试。")
            spans[key] = line.text[match.start():end]
            fields[key] = {"value": value, "line_ids": [line.id]}
        # A standalone document heading can supply the literal hospital name.
        if not matches and "hospital" not in fields:
            header = re.fullmatch(r"([\u4e00-\u9fff]{2,40}医院)\s*(?:门诊病历|出院小结|门诊记录)?", line.text)
            if header:
                fields["hospital"] = {"value": header[1], "line_ids": [line.id]}

    for key in duplicates:
        del fields[key]
    if not any(key in fields for key in ("chief_complaint", "present_history", "diagnosis",
                                          "treatment", "discharge_advice")):
        raise ParserError("未识别出明确的病历字段。请按「主诉：…」「现病史：…」分行粘贴，检查是否有重复标题。")
    start = "\n".join(line.text for line in lines[:5])
    kind = ("discharge" if "出院小结" in start or "出院记录" in start or "discharge_date" in fields
            else "outpatient" if "门诊" in start or "visit_date" in fields else "unknown")
    result = ground_result({"document_type": kind, "fields": fields}, lines, local_spans=spans)
    result["model"] = "local-labels-v1"
    for key in sorted(duplicates):
        result["warnings"].append(f"{FIELD_LABELS[key]}有多个不同值，已留空，请核对原文。")
    result["warnings"].append("本地提取仅识别同一行内带标题的文字，跨行内容和未识别项请对照原文补充。")
    return result
