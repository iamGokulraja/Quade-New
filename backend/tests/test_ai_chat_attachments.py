"""Unit tests for QUADE AI Chatbot file attachment extraction & validation."""

import io
import zipfile
import openpyxl
import pytest
from fastapi import HTTPException

from app.api.v1.endpoints.ai_platform import _extract_attachment_text


def test_extract_csv_attachment():
    raw = b"Item,Qty,Material\nReception Desk,2,White Oak\nWall Panel,5,Walnut\n"
    ftype, text = _extract_attachment_text("bom.csv", raw)
    assert ftype == "csv"
    assert "Reception Desk" in text
    assert "White Oak" in text


def test_extract_xlsx_attachment():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Schedule"
    ws.append(["Code", "Cabinet", "Finish"])
    ws.append(["C-101", "Base Cabinet", "PL-01"])
    buf = io.BytesIO()
    wb.save(buf)

    ftype, text = _extract_attachment_text("schedule.xlsx", buf.getvalue())
    assert ftype == "xlsx"
    assert "Base Cabinet" in text
    assert "PL-01" in text


def test_extract_docx_attachment():
    xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p><w:r><w:t>AWI Custom Grade Millwork Spec</w:t></w:r></w:p></w:body>"
        "</w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/document.xml", xml)

    ftype, text = _extract_attachment_text("spec.docx", buf.getvalue())
    assert ftype == "docx"
    assert "AWI Custom Grade Millwork Spec" in text


def test_reject_unsupported_extension():
    with pytest.raises(HTTPException) as exc:
        _extract_attachment_text("malware.exe", b"MZ...")
    assert exc.value.status_code == 400


def test_reject_oversized_file():
    oversized = b"x" * (20 * 1024 * 1024 + 1)
    with pytest.raises(HTTPException) as exc:
        _extract_attachment_text("huge.csv", oversized)
    assert exc.value.status_code == 413
