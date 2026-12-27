"""Read-only, revision-aware projection for the on-device evidence index."""

from __future__ import annotations

import json

from sqlalchemy import and_, select

from medical_parser.schema import FIELD_LABELS
from service.models.health_record import HealthRecord
from service.models.health_record_revision import HealthRecordVersion
from service.models.medical_document import MedicalDocument

# Never ship identity fields, file names, raw message text or unrelated metadata
# to the local search index. Source pages are fetched on deliberate inspection.
CLINICAL_FIELDS = ("hospital", "department", "chief_complaint", "present_history",
                   "past_history", "allergies", "examination", "diagnosis",
                   "treatment", "discharge_advice")
DETAIL_FIELDS = {
    "temperature_c": ("体温", ("temperature_c", "体温", "体温值")),
    "pulse_bpm": ("静息心率", ("pulse_bpm", "resting_pulse_bpm", "静息心率")),
    "body_site": ("部位", ("body_site", "部位")),
    "severity": ("程度", ("severity", "程度")),
    "duration": ("持续时间", ("duration", "持续时间")),
    "trend": ("变化", ("trend", "变化")),
    "medication_name": ("药品名称", ("medication_name", "药品名称", "药名")),
    "dose_text": ("实际服用情况", ("dose_text", "实际服用情况")),
    "visit_facility": ("就诊机构", ("visit_facility", "就诊机构")),
    "user_note": ("补充记录", ("user_note", "补充记录")),
}
MAX_RECORDS = 200
MAX_INDEX_CHARS = 200_000


def _literal(value):
    if isinstance(value, bool) or not isinstance(value, (str, float, int)):
        return ""
    return str(value).strip()


def project(record: HealthRecord, revision: int, document: MedicalDocument | None) -> dict:
    details = record.details
    facts = []
    title = record.title
    if record.source == "document":
        parsed = json.loads(document.result_json) if document else {}
        reviewed = (json.loads(document.reviewed_json) if document and document.reviewed_json else {})
        title = {"outpatient": "门诊病历", "discharge": "出院小结"}.get(parsed.get("document_type"), "就诊记录")
        for key in CLINICAL_FIELDS:
            label = FIELD_LABELS[key]
            value = _literal(details.get(label))
            if not value:
                continue
            original = parsed.get("fields", {}).get(key, {})
            refs = [line["id"] for line in original.get("evidence", [])]
            unchanged = (value == original.get("value") == reviewed.get("fields", {}).get(key))
            # An edit may keep a reference to the prior source, but must never
            # be presented as a quote, even if it matches a different line.
            provenance = "source" if unchanged and refs else "edited" if document else "detached"
            facts.append({"key": key, "label": label, "value": value, "kind": provenance, "refs": refs})
    else:
        def add(key, label, value):
            if value:
                facts.append({"key": key, "label": label, "value": value, "kind": "entry", "refs": []})

        add("summary", "记录内容", record.summary or record.title)
        for key, (label, aliases) in DETAIL_FIELDS.items():
            value = next((_literal(details[k]) for k in aliases if _literal(details.get(k))), "")
            add(key, label, value)

    return {"id": record.id, "revision": revision, "at": record.observed_at.isoformat(),
            "precision": record.time_precision, "type": record.record_type, "title": title,
            "source": record.source, "document": document.public_id if document else None, "facts": facts}


class EvidenceService:
    def __init__(self, db_client):
        self.db_client = db_client

    def snapshot(self, user_id: int) -> dict:
        # One ordered read, with owner constraints on every joined table. Never
        # take a document id from the editable details JSON.
        stmt = (
            select(HealthRecord, HealthRecordVersion.revision, MedicalDocument)
            .outerjoin(HealthRecordVersion, and_(
                HealthRecordVersion.record_id == HealthRecord.id,
                HealthRecordVersion.user_id == user_id))
            .outerjoin(MedicalDocument, and_(
                MedicalDocument.health_record_id == HealthRecord.id,
                MedicalDocument.user_id == user_id, MedicalDocument.status == "confirmed",
                HealthRecord.source == "document"))
            .where(HealthRecord.user_id == user_id, HealthRecord.status != "deleted")
            .order_by(HealthRecord.observed_at.desc(), HealthRecord.id.desc())
            .limit(MAX_RECORDS + 1).execution_options(yield_per=8)
        )
        items, chars, limited = [], 0, False
        with self.db_client.get_session() as session:
            for record, revision, document in session.execute(stmt):
                item = project(record, revision or 1, document)
                chars += sum(len(fact["value"]) for fact in item["facts"])
                if len(items) >= MAX_RECORDS or chars > MAX_INDEX_CHARS:
                    limited = True
                    break
                items.append(item)
        return {"schema": "aide.evidence.v1", "records": items, "limited": limited}
