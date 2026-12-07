import logging

import pytest

from app.logging import perf_span, perf_elapsed, request_id


def test_perf_records_keep_trace_and_report_errors(caplog):
    token = request_id.set("benchmark-trace")
    try:
        with caplog.at_level(logging.INFO, logger="uvicorn.error.bolchaal.api"):
            with perf_span("example.success"):
                pass
            with pytest.raises(ValueError):
                with perf_span("example.failure"):
                    raise ValueError("sensitive test input")
            perf_elapsed("example.aggregate", .123, candidate_count=10)
        assert "stage=example.success" in caplog.text
        assert "stage=example.failure" in caplog.text
        assert "status=error" in caplog.text
        assert "trace=benchmark-trace" in caplog.text
        assert "duration_ms=123.000" in caplog.text
        assert "sensitive test input" not in caplog.text
    finally:
        request_id.reset(token)
