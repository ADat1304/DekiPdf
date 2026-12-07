from pathlib import Path
import shutil
import subprocess
import tempfile


def is_ocr_available() -> bool:
    return shutil.which("ocrmypdf") is not None


def run_ocr_on_pdf_bytes(pdf_bytes: bytes, language: str = "eng") -> tuple[bytes, bool]:
    """Run OCRmyPDF to embed a selectable text layer into a scanned PDF.

    Returns (resulting_pdf_bytes, ocr_applied).
    """
    if not is_ocr_available():
        return pdf_bytes, False

    with tempfile.TemporaryDirectory(prefix="dekipdf_ocr_") as tmpdir:
        tmp_path = Path(tmpdir)
        in_file = tmp_path / "input.pdf"
        out_file = tmp_path / "output.pdf"
        in_file.write_bytes(pdf_bytes)

        cmd = [
            "ocrmypdf",
            "--skip-text",
            "--deskew",
            "--optimize",
            "0",
            "-l",
            language,
            str(in_file),
            str(out_file),
        ]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=300,
        )
        if proc.returncode != 0:
            err_msg = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
            raise RuntimeError(f"OCRmyPDF lỗi: {err_msg[:300]}")

        if not out_file.exists() or out_file.stat().st_size == 0:
            raise RuntimeError("OCRmyPDF không tạo được file đầu ra.")

        return out_file.read_bytes(), True
