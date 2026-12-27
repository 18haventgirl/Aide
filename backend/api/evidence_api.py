"""Only the authenticated owner's confirmed facts, without a search query."""

from fastapi import APIRouter

from core.auth_core import CurrentUser, success_response
from service.service_manager import service_manager
from service.services.evidence_service import EvidenceService

evidence_router = APIRouter(prefix="/evidence", tags=["档案检索"])


@evidence_router.get("")
def evidence_snapshot(current_user: dict = CurrentUser):
    service = service_manager.get_service("evidence", EvidenceService)
    return success_response(service.snapshot(int(current_user["user_id"])))
