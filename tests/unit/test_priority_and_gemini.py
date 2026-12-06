from argus_runtime.gemini.investigator import GeminiInvestigator
from argus_runtime.policy.priority import calculate_priority


def test_priority_formula_and_bands():
    p1 = calculate_priority(5, 5, 4)
    assert p1.score == 4.75 and p1.band == "P1"

    p2 = calculate_priority(4, 4, 3)
    assert p2.score == 3.75 and p2.band == "P2"

    p3 = calculate_priority(3, 3, 2)
    assert p3.score == 2.75 and p3.band == "P3"

    p4 = calculate_priority(2, 2, 1)
    assert p4.score == 1.75 and p4.band == "P4"

    p5 = calculate_priority(1, 1, 1)
    assert p5.score == 1.0 and p5.band == "P5"


def test_priority_escalation_override():
    res = calculate_priority(1, 1, 1, escalation_override="confirmed_data_loss")
    assert res.band == "P1"
    assert res.score == 5.0
    assert res.escalated is True


def test_gemini_investigator_deterministic_fallback():
    inv = GeminiInvestigator(api_key="")
    out = inv.investigate({"anomalyType": "service_failure", "target": "nginx.service", "evidence": {"state": "failed"}})
    assert "service_failure" in out["summary"]
    assert out["canOverridePriority"] is False
