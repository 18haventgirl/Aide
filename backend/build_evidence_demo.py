"""Generate a deterministic synthetic case through the production local parser.

No configuration secrets, application database, network or model needed.
Run from backend with python build_evidence_demo.py [--check].
"""

import argparse
import json
from datetime import date, datetime
from pathlib import Path

from medical_parser.documents import extract_text
from medical_parser.local import extract_local
from medical_parser.schema import FIELD_LABELS
from service.models.health_record import HealthRecord
from service.models.medical_document import MedicalDocument
from service.services.evidence_service import project

OUTPUT = Path(__file__).resolve().parents[1] / "ui/src/studio/demo.json"
VISITS = {
    3: """主诉：发热伴干咳 2 天，夜间明显。
现病史：夜里咳醒两次，偶有咽部不适。
既往史：否认哮喘病史。
过敏史：未详。
查体：体温 38.1 ℃。
初步诊断：上呼吸道感染（待排）。
处理：本次未开药。
医嘱：记录体温，复诊时携带测量记录。""",
    8: """主诉：发热已缓解，仍有阵发性干咳。
现病史：白天咳嗽减少，夜间仍有咳嗽。
过敏史：自述花粉过敏。
查体：体温 37.0 ℃。
初步诊断：咳嗽原因待查。
处理：未新增用药。
医嘱：下次复诊时带上既往检查报告。""",
    15: """主诉：偶有干咳，夜间不再咳醒。
现病史：近三天仅晨起时偶尔咳嗽，未再发热。
过敏史：自述花粉过敏。
查体：体温 36.6 ℃。
处理：本次未调整用药。
医嘱：复诊时带上体温记录和既往检查报告。""",
    16: """主诉：晨起偶有干咳。
现病史：昨晚未再咳醒，晨起有轻微咳嗽。
过敏史：自述花粉过敏。
查体：体温 36.5 ℃。
处理：本次未开药。
医嘱：下次就诊带上用药清单和测量记录。""",
}
TEMPERATURES = [37.5, 38.1, 38.4, 37.9, 37.4, 37.6, 37.0, 36.8, 37.1, 36.9, 36.7, 36.8, 36.5, 36.6]
PULSES = [85, 91, 93, 87, 84, 85, 78, 76, 80, 78, 72, 73, 70, 71]


def build():
    records, sources, preview = [], {}, None
    for day, body in VISITS.items():
        when = date(2026, 11, day).isoformat()
        dept = "全科门诊" if day == 3 else "呼吸内科"
        text = f"【虚构样例 · 无真实患者】\n云杉示例医院 门诊病历\n科室：{dept}\n就诊日期：{when}\n{body}"
        result = extract_local(extract_text(text))
        fields = {key: data["value"] for key, data in result["fields"].items()}
        if day == 8:
            fields["allergies"] = "花粉过敏（本人补充，春季明显）。"
        public_id = f"sample-{day}"
        record = HealthRecord(id=day, observed_at=datetime(2026, 11, day), title="门诊病历",
                              source="document", time_precision="day", record_type="visit")
        record.details = {FIELD_LABELS[key]: value for key, value in fields.items() if value}
        document = MedicalDocument(public_id=public_id, result_json=json.dumps(result),
                                   reviewed_json=json.dumps({"fields": fields, "observed_date": when}))
        if day == 16:
            preview = {"record": project(record, 1, document), "lines": result["source_lines"]}
            continue
        records.append(project(record, 1, document))
        sources[public_id] = result["source_lines"]

    def manual(day, hour, key, title, summary, details):
        record = HealthRecord(id=100 * hour + day, observed_at=datetime(2026, 11, day, hour, 30),
                              title=title, summary=summary, source="manual", time_precision="minute", record_type=key)
        record.details = details
        records.append(project(record, 1, None))

    for day, (temp, bpm) in enumerate(zip(TEMPERATURES, PULSES, strict=True), 2):
        manual(day, 8, "vital", "晨间测量", "", {"temperature_c": temp, "pulse_bpm": bpm})
    manual(6, 21, "symptom", "夜间干咳", "夜间咳嗽影响睡眠，记录咳醒 1 次。", {"severity": "中等"})
    manual(12, 19, "symptom", "咳嗽减少", "白天咳嗽次数减少，昨晚没有咳醒。", {"trend": "减少"})
    manual(14, 20, "medication", "用药记录", "已整理本次就诊的用药清单，未自行加药。", {})
    return {"schema": "aide.evidence.v1", "records": sorted(records, key=lambda item: item["at"], reverse=True),
            "sources": sources, "preview": preview, "limited": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    expected = json.dumps(build(), indent=2, ensure_ascii=False) + "\n"
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_text(encoding="utf-8") != expected:
            raise SystemExit("Demo is stale. Regenerate with python build_evidence_demo.py")
    else:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_text(expected, encoding="utf-8", newline="\n")
    print("Demo projection verified.")
