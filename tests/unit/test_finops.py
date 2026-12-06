from argus_runtime.finops.analyzer import FinOpsAnalyzer


def test_finops_distinguishes_local_efficiency_from_priced_savings():
    analyzer = FinOpsAnalyzer()

    # Without pricing source -> resource_efficiency, never claims dollar savings
    local_recs = analyzer.analyze_host("host-1", [5.0] * 12, [10.0] * 12, 8, 16.0)
    assert len(local_recs) == 2
    assert local_recs[0]["impactType"] == "resource_efficiency"
    assert "$" not in local_recs[0]["estimatedImpact"]
    assert local_recs[0]["requiresApproval"] is True

    # With configured pricing source -> financial_savings
    cloud_recs = analyzer.analyze_host(
        "host-2", [5.0] * 12, [50.0] * 12, 8, 16.0, pricing_per_core_month=10.0
    )
    assert len(cloud_recs) == 1
    assert cloud_recs[0]["impactType"] == "financial_savings"
    assert "$40.0/month" in cloud_recs[0]["estimatedImpact"]
