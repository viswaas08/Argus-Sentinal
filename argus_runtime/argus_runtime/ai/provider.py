from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class TokenUsage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class AIResponse(BaseModel):
    content: str
    model: str
    provider: str
    usage: TokenUsage = Field(default_factory=TokenUsage)
    references: List[str] = Field(default_factory=list)
    advisory_only: bool = True


class IncidentAnalysisOutput(BaseModel):
    incident_summary: str
    severity: Literal["P1", "P2", "P3", "P4", "P5", "critical", "high", "medium", "low"]
    probable_root_cause: str
    confirmed_facts: List[str] = Field(default_factory=list)
    ai_hypotheses: List[str] = Field(default_factory=list)
    supporting_evidence: List[str] = Field(default_factory=list)
    confidence_level: float = Field(ge=0.0, le=1.0)
    recommended_investigation_steps: List[str] = Field(default_factory=list)
    recommended_remediation: str
    related_references: List[str] = Field(default_factory=list)
    advisory_only: bool = True


class DiagnosticAnalysisOutput(BaseModel):
    summary: str
    probable_cause: str
    troubleshooting_steps: List[str] = Field(default_factory=list)
    confidence: float = Field(ge=0.0, le=1.0)
    requires_admin_confirmation: bool = True
    advisory_only: bool = True


class ProviderAvailability(BaseModel):
    available: bool
    provider: str
    model: str
    discovered_models: List[str] = Field(default_factory=list)
    error: Optional[str] = None


class AIProvider(ABC):
    """Extensible GenAI provider interface for Argus Sentinel."""

    name: str = "base"

    @abstractmethod
    def check_availability(self) -> ProviderAvailability:
        raise NotImplementedError

    @abstractmethod
    def generate_response(
        self,
        prompt: str,
        context: Dict[str, Any],
        history: Optional[List[Dict[str, str]]] = None,
    ) -> AIResponse:
        raise NotImplementedError

    @abstractmethod
    def analyze_incident(self, context: Dict[str, Any]) -> IncidentAnalysisOutput:
        raise NotImplementedError

    @abstractmethod
    def analyze_diagnostics(self, context: Dict[str, Any]) -> DiagnosticAnalysisOutput:
        raise NotImplementedError

    @abstractmethod
    def summarize_system_health(self, context: Dict[str, Any]) -> AIResponse:
        raise NotImplementedError
