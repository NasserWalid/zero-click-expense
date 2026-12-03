import csv
import io
import json
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone
from typing import Optional

from fpdf import FPDF
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy.orm import Session

from models.domain import Expense
from schemas.api_schemas import ExportFormat


def _ascii_safe(text: Optional[str]) -> str:
    if not text:
        return ""
    normalized = (
        text.replace("\u2014", "-")
        .replace("\u2013", "-")
        .replace("\u2019", "'")
        .replace("\u2018", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u00a0", " ")
        .replace("\u202f", " ")
    )
    decomposed = unicodedata.normalize("NFKD", normalized)
    return decomposed.encode("latin-1", "ignore").decode("latin-1")


def _vat_account(standard: str) -> tuple[str, str]:
    if (standard or "").upper() == "PCG":
        return "445660", "TVA deductible sur autres biens et services"
    return "445200", "TVA recuperable sur achats"


def _counterparty_account(expense: Expense) -> tuple[str, str]:
    std = (expense.accounting_standard or "SYSCOHADA").upper()
    if expense.payment_method in {"card", "mobile_money", "cash"}:
        if std == "PCG":
            return "512000", "Banque"
        return "521000", "Banques locales"
    return "401100", "Fournisseurs"


def _balanced_amounts(expense: Expense) -> tuple[float, float, float]:
    """Return (debit_ht, debit_vat, credit_ttc) strictly balanced so debit_ht + debit_vat == credit_ttc."""
    ttc = round(float(expense.amount_ttc or 0.0), 2)
    vat = round(max(0.0, min(ttc, float(expense.tax_amount or 0.0))), 2)
    ht = round(ttc - vat, 2)
    return ht, vat, ttc


def _entry_date_iso(expense: Expense) -> str:
    if expense.invoice_date and len(expense.invoice_date) >= 10:
        return expense.invoice_date[:10]
    if isinstance(expense.created_at, datetime):
        return expense.created_at.strftime("%Y-%m-%d")
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _entry_date_fec(expense: Expense) -> str:
    return _entry_date_iso(expense).replace("-", "")


def _fmt_fec_amount(value: float) -> str:
    return f"{value:.2f}".replace(".", ",")


def query_export_expenses(
    db: Session,
    *,
    status_filter: Optional[str] = "approved",
    accounting_standard: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
) -> list[Expense]:
    query = db.query(Expense)
    if status_filter and status_filter.lower() != "all":
        query = query.filter(Expense.status == status_filter.lower())
    if accounting_standard:
        query = query.filter(Expense.accounting_standard == accounting_standard.upper())
    if date_from:
        query = query.filter(Expense.invoice_date >= date_from[:10])
    if date_to:
        query = query.filter(Expense.invoice_date <= date_to[:10])
    return query.order_by(Expense.invoice_date.asc(), Expense.id.asc()).all()


def summarize_currencies(expenses: list[Expense]) -> tuple[float, dict[str, float]]:
    totals: dict[str, float] = defaultdict(float)
    grand = 0.0
    for exp in expenses:
        amt = round(float(exp.amount_ttc or 0.0), 2)
        curr = (exp.currency or "XOF").upper()
        totals[curr] = round(totals[curr] + amt, 2)
        grand = round(grand + amt, 2)
    return grand, dict(totals)


def generate_odoo_csv(expenses: list[Expense]) -> bytes:
    """Generate balanced double-entry Odoo Accounting Import CSV (Debit == Credit per expense)."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "date",
            "journal_id",
            "ref",
            "line_ids/account_id",
            "line_ids/name",
            "line_ids/debit",
            "line_ids/credit",
            "line_ids/analytic_distribution",
        ]
    )

    for exp in expenses:
        ht, vat, ttc = _balanced_amounts(exp)
        entry_id = f"zce_move_{exp.id}"
        entry_date = _entry_date_iso(exp)
        ref = exp.invoice_number or f"ZCE-{exp.id:05d}"
        analytic = json.dumps({exp.cost_center: 100}) if exp.cost_center else ""
        vat_code, vat_label = _vat_account(exp.accounting_standard)
        cp_code, cp_label = _counterparty_account(exp)

        # Debit 1: Expense charge account (HT)
        writer.writerow(
            [
                entry_id,
                entry_date,
                "PUR",
                ref,
                exp.account_code,
                f"{exp.merchant} - {exp.category}",
                f"{ht:.2f}",
                "0.00",
                analytic,
            ]
        )

        # Debit 2: Recoverable VAT account (if > 0)
        if vat > 0:
            writer.writerow(
                [
                    "",
                    "",
                    "",
                    "",
                    vat_code,
                    f"{vat_label} - {exp.merchant}",
                    f"{vat:.2f}",
                    "0.00",
                    "",
                ]
            )

        # Credit 3: Counterparty supplier / bank account (TTC)
        writer.writerow(
            [
                "",
                "",
                "",
                "",
                cp_code,
                f"{cp_label} - {exp.merchant}",
                "0.00",
                f"{ttc:.2f}",
                "",
            ]
        )

    return buf.getvalue().encode("utf-8")


FEC_HEADERS = [
    "JournalCode",
    "JournalLib",
    "EcritureNum",
    "EcritureDate",
    "CompteNum",
    "CompteLib",
    "CompAuxNum",
    "CompAuxLib",
    "PieceRef",
    "PieceDate",
    "EcritureLib",
    "Debit",
    "Credit",
    "EcritureLet",
    "DateLet",
    "ValidDate",
    "Montantdevise",
    "Idevise",
]


def generate_fec(expenses: list[Expense]) -> bytes:
    """Generate 18-column tab-separated standard FEC accounting file (balanced Debit == Credit)."""
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter="\t", lineterminator="\n")
    writer.writerow(FEC_HEADERS)

    valid_date = datetime.now(timezone.utc).strftime("%Y%m%d")

    for seq, exp in enumerate(expenses, start=1):
        ht, vat, ttc = _balanced_amounts(exp)
        ecriture_num = f"AC-{seq:06d}"
        fec_date = _entry_date_fec(exp)
        piece_ref = exp.invoice_number or f"ZCE-{exp.id:05d}"
        currency = (exp.currency or "XOF").upper()
        vat_code, vat_label = _vat_account(exp.accounting_standard)
        cp_code, cp_label = _counterparty_account(exp)
        aux_num = f"F{exp.id:04d}" if cp_code.startswith("401") else ""
        aux_lib = exp.merchant if aux_num else ""

        # Expense debit line
        writer.writerow(
            [
                "AC",
                "Achats",
                ecriture_num,
                fec_date,
                exp.account_code,
                exp.account_label,
                "",
                "",
                piece_ref,
                fec_date,
                f"{exp.merchant} ({exp.category})",
                _fmt_fec_amount(ht),
                "0,00",
                "",
                "",
                valid_date,
                _fmt_fec_amount(ht),
                currency,
            ]
        )

        # VAT debit line
        if vat > 0:
            writer.writerow(
                [
                    "AC",
                    "Achats",
                    ecriture_num,
                    fec_date,
                    vat_code,
                    vat_label,
                    "",
                    "",
                    piece_ref,
                    fec_date,
                    f"TVA {exp.merchant}",
                    _fmt_fec_amount(vat),
                    "0,00",
                    "",
                    "",
                    valid_date,
                    _fmt_fec_amount(vat),
                    currency,
                ]
            )

        # Counterparty credit line
        writer.writerow(
            [
                "AC",
                "Achats",
                ecriture_num,
                fec_date,
                cp_code,
                cp_label,
                aux_num,
                aux_lib,
                piece_ref,
                fec_date,
                f"{exp.merchant} - TTC",
                "0,00",
                _fmt_fec_amount(ttc),
                "",
                "",
                valid_date,
                _fmt_fec_amount(ttc),
                currency,
            ]
        )

    return buf.getvalue().encode("utf-8")


def generate_excel(expenses: list[Expense]) -> bytes:
    """Generate 3-sheet analytical Excel workbook (.xlsx)."""
    wb = Workbook()
    header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=10)
    bold_font = Font(bold=True, size=10)

    def style_header(ws, headers: list[str]) -> None:
        ws.append(headers)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="left", vertical="center")

    def auto_width(ws) -> None:
        for col in ws.columns:
            max_len = max(len(str(cell.value or "")) for cell in col)
            ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 4, 12), 42)

    # Sheet 1: Summary by Category
    ws_summary = wb.active
    ws_summary.title = "Summary by Category"
    style_header(ws_summary, ["Category", "Standard", "Currency", "Count", "Total HT", "Total VAT", "Total TTC"])

    grouped: dict[tuple[str, str, str], list[float]] = {}
    for exp in expenses:
        key = (exp.category, exp.accounting_standard, exp.currency)
        acc = grouped.setdefault(key, [0, 0.0, 0.0, 0.0])
        acc[0] += 1
        acc[1] = round(acc[1] + float(exp.amount_ht or 0.0), 2)
        acc[2] = round(acc[2] + float(exp.tax_amount or 0.0), 2)
        acc[3] = round(acc[3] + float(exp.amount_ttc or 0.0), 2)

    for (cat, std, curr), (cnt, ht, vat, ttc) in sorted(grouped.items()):
        ws_summary.append([cat, std, curr, int(cnt), ht, vat, ttc])

    if grouped:
        total_row = ws_summary.max_row + 1
        ws_summary.append(
            [
                "TOTAL",
                "",
                "",
                len(expenses),
                round(sum(v[1] for v in grouped.values()), 2),
                round(sum(v[2] for v in grouped.values()), 2),
                round(sum(v[3] for v in grouped.values()), 2),
            ]
        )
        for col_idx in range(1, 8):
            ws_summary.cell(row=total_row, column=col_idx).font = bold_font
    auto_width(ws_summary)

    # Sheet 2: Expense Ledger
    ws_ledger = wb.create_sheet(title="Expense Ledger")
    style_header(
        ws_ledger,
        [
            "ID",
            "Date",
            "Merchant",
            "Invoice #",
            "Standard",
            "Account Code",
            "Category",
            "Cost Center",
            "Currency",
            "Amount HT",
            "VAT Rate %",
            "VAT Amount",
            "Amount TTC",
            "Status",
            "Channel",
        ],
    )
    for exp in expenses:
        ws_ledger.append(
            [
                exp.id,
                _entry_date_iso(exp),
                exp.merchant,
                exp.invoice_number or "",
                exp.accounting_standard,
                exp.account_code,
                exp.category,
                exp.cost_center or "",
                exp.currency,
                round(float(exp.amount_ht or 0.0), 2),
                round(float(exp.tax_rate or 0.0), 2),
                round(float(exp.tax_amount or 0.0), 2),
                round(float(exp.amount_ttc or 0.0), 2),
                exp.status,
                exp.source_channel,
            ]
        )
    auto_width(ws_ledger)

    # Sheet 3: Flags & Anomalies
    ws_flags = wb.create_sheet(title="Flags & Anomalies")
    style_header(
        ws_flags,
        [
            "Expense ID",
            "Merchant",
            "Amount TTC",
            "Currency",
            "Tax Mismatch",
            "Duplicate Of",
            "Policy Flags",
            "Override Reason",
        ],
    )
    for exp in expenses:
        flags = exp.policy_flags or []
        if flags or exp.tax_mismatch_flag or exp.duplicate_of_id or exp.override_reason:
            flag_str = "; ".join(f"[{f.get('severity')}] {f.get('code')}" for f in flags if isinstance(f, dict))
            ws_flags.append(
                [
                    exp.id,
                    exp.merchant,
                    round(float(exp.amount_ttc or 0.0), 2),
                    exp.currency,
                    "YES" if exp.tax_mismatch_flag else "NO",
                    exp.duplicate_of_id or "",
                    flag_str,
                    exp.override_reason or "",
                ]
            )
    auto_width(ws_flags)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def generate_pdf(
    expenses: list[Expense],
    *,
    generated_by: str,
    status_filter: Optional[str],
    accounting_standard: Optional[str],
    date_from: Optional[str],
    date_to: Optional[str],
) -> bytes:
    """Generate institutional consolidated expense report PDF with signature block."""
    pdf = FPDF(orientation="L", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.add_page()

    # Header band
    pdf.set_fill_color(15, 23, 42)
    pdf.rect(10, 10, 277, 16, style="F")
    pdf.set_xy(14, 13)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 13)
    pdf.cell(160, 6, "ZERO-CLICK EXPENSE - CONSOLIDATED EXPENSE REPORT")
    pdf.set_font("Helvetica", "", 9)
    pdf.cell(
        109,
        6,
        f"Generated: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
        align="R",
    )

    # Filter & metadata line
    pdf.set_xy(10, 29)
    pdf.set_text_color(51, 65, 85)
    pdf.set_font("Helvetica", "", 9)
    period = f"{date_from or 'Start'} to {date_to or 'Present'}"
    meta = (
        f"Prepared by: {_ascii_safe(generated_by)}   |   "
        f"Status: {(status_filter or 'all').upper()}   |   "
        f"Standard: {accounting_standard or 'ALL (SYSCOHADA / PCG)'}   |   "
        f"Period: {period}   |   Items: {len(expenses)}"
    )
    pdf.cell(277, 6, meta, new_x="LMARGIN", new_y="NEXT")

    # Multi-currency HT / VAT / TTC summary
    pdf.ln(2)
    pdf.set_font("Helvetica", "B", 10)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(277, 6, "Multi-Currency Summary", new_x="LMARGIN", new_y="NEXT")

    curr_totals: dict[str, list[float]] = {}
    for exp in expenses:
        curr = (exp.currency or "XOF").upper()
        slot = curr_totals.setdefault(curr, [0, 0.0, 0.0, 0.0])
        slot[0] += 1
        slot[1] = round(slot[1] + float(exp.amount_ht or 0.0), 2)
        slot[2] = round(slot[2] + float(exp.tax_amount or 0.0), 2)
        slot[3] = round(slot[3] + float(exp.amount_ttc or 0.0), 2)

    pdf.set_fill_color(241, 245, 249)
    pdf.set_font("Helvetica", "B", 8)
    for label, w, align in (
        ("Currency", 35, "L"),
        ("Count", 25, "R"),
        ("Total HT", 55, "R"),
        ("Total VAT", 55, "R"),
        ("Total TTC", 55, "R"),
    ):
        pdf.cell(w, 6, label, border=1, fill=True, align=align)
    pdf.ln()

    pdf.set_font("Helvetica", "", 8)
    if not curr_totals:
        pdf.cell(225, 6, "No expenses matched the selected export criteria.", border=1)
        pdf.ln()
    else:
        for curr, (cnt, ht, vat, ttc) in sorted(curr_totals.items()):
            pdf.cell(35, 6, curr, border=1)
            pdf.cell(25, 6, str(int(cnt)), border=1, align="R")
            pdf.cell(55, 6, f"{ht:,.2f} {curr}", border=1, align="R")
            pdf.cell(55, 6, f"{vat:,.2f} {curr}", border=1, align="R")
            pdf.cell(55, 6, f"{ttc:,.2f} {curr}", border=1, align="R")
            pdf.ln()

    # Expense detail table
    pdf.ln(4)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(277, 6, "Itemized Expenses", new_x="LMARGIN", new_y="NEXT")

    cols = [
        ("ID", 14, "L"),
        ("Date", 24, "L"),
        ("Merchant", 62, "L"),
        ("Invoice #", 34, "L"),
        ("Acct / Std", 30, "L"),
        ("HT", 32, "R"),
        ("VAT", 28, "R"),
        ("TTC", 33, "R"),
        ("Status", 20, "L"),
    ]
    pdf.set_fill_color(15, 23, 42)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 8)
    for label, w, align in cols:
        pdf.cell(w, 6, label, border=1, fill=True, align=align)
    pdf.ln()

    pdf.set_text_color(15, 23, 42)
    pdf.set_font("Helvetica", "", 8)
    for exp in expenses:
        row_vals = [
            f"#{exp.id}",
            _entry_date_iso(exp),
            _ascii_safe(exp.merchant)[:34],
            _ascii_safe(exp.invoice_number or "-")[:18],
            f"{exp.account_code} {exp.accounting_standard[:3]}",
            f"{float(exp.amount_ht or 0.0):,.2f}",
            f"{float(exp.tax_amount or 0.0):,.2f}",
            f"{float(exp.amount_ttc or 0.0):,.2f} {exp.currency}",
            exp.status.upper(),
        ]
        for val, (_, w, align) in zip(row_vals, cols):
            pdf.cell(w, 6, val, border=1, align=align)
        pdf.ln()

    # Validation & Signature block
    pdf.ln(8)
    pdf.set_draw_color(148, 163, 184)
    y_sig = pdf.get_y()
    if y_sig > 165:
        pdf.add_page()
        y_sig = pdf.get_y()
    pdf.set_font("Helvetica", "B", 9)
    pdf.cell(90, 6, "Prepared & Verified By (Accountant)", border="T")
    pdf.cell(10, 6, "")
    pdf.cell(90, 6, "Approved By (Finance Director)", border="T")
    pdf.cell(10, 6, "")
    pdf.cell(77, 6, "Date & Company Stamp", border="T")
    pdf.ln(10)
    pdf.set_font("Helvetica", "", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.cell(90, 5, _ascii_safe(generated_by))
    pdf.cell(10, 5, "")
    pdf.cell(90, 5, "Signature: ___________________________")
    pdf.cell(10, 5, "")
    pdf.cell(77, 5, datetime.now(timezone.utc).strftime("%Y-%m-%d"))

    raw = pdf.output()
    return bytes(raw) if isinstance(raw, (bytes, bytearray)) else raw.encode("latin-1")


EXPORT_MEDIA_TYPES: dict[ExportFormat, tuple[str, str]] = {
    ExportFormat.odoo_csv: ("text/csv; charset=utf-8", "csv"),
    ExportFormat.fec: ("text/plain; charset=utf-8", "txt"),
    ExportFormat.excel: (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xlsx",
    ),
    ExportFormat.pdf: ("application/pdf", "pdf"),
}


def build_export_artifact(
    fmt: ExportFormat,
    expenses: list[Expense],
    *,
    generated_by: str,
    status_filter: Optional[str],
    accounting_standard: Optional[str],
    date_from: Optional[str],
    date_to: Optional[str],
) -> tuple[bytes, str, str]:
    """Return (bytes, media_type, filename)."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    media_type, ext = EXPORT_MEDIA_TYPES[fmt]
    std_tag = (accounting_standard or "ALL").lower()
    filename = f"zero_click_{fmt.value}_{std_tag}_{stamp}.{ext}"

    if fmt == ExportFormat.odoo_csv:
        content = generate_odoo_csv(expenses)
    elif fmt == ExportFormat.fec:
        content = generate_fec(expenses)
    elif fmt == ExportFormat.excel:
        content = generate_excel(expenses)
    else:
        content = generate_pdf(
            expenses,
            generated_by=generated_by,
            status_filter=status_filter,
            accounting_standard=accounting_standard,
            date_from=date_from,
            date_to=date_to,
        )
    return content, media_type, filename
