import { expect, test } from "@playwright/test";

const API_BASE = (process.env.E2E_API_URL || "http://localhost:8000").replace(/\/$/, "");

/** Build a minimal valid 1x1 PNG buffer with a unique tEXt chunk for deterministic SHA-256 duplicate testing. */
function buildUniquePngBuffer(tag: string): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  // 1x1 RGBA IHDR
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  // Compressed single transparent pixel (zlib stream for filter 0 + 4 zero bytes)
  const idat = Buffer.from([
    0x78, 0x9c, 0x63, 0x60, 0x00, 0x02, 0x00, 0x00, 0x05, 0x00, 0x01,
  ]);
  const textPayload = Buffer.from(`E2E-Run\0${tag}`, "latin1");

  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("tEXt", textPayload),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

test.describe("Zero-Click Expense — Full E2E Workflow", () => {
  test("covers auth, executive dashboard, Ctrl+K, duplicate override, SMS ingest, ERP export, audit & RBAC", async ({
    page,
    request,
  }) => {
    const runTag = `e2e-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const receiptPng = buildUniquePngBuffer(runTag);

    // 1. Unauthenticated redirect -> /login, Admin sign-in -> /dashboard KPIs
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Zero-Click Expense" })).toBeVisible();

    await page.fill("#email", "admin@zeroclick.local");
    await page.fill("#password", "Admin123!");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Executive Dashboard" })).toBeVisible();
    await expect(page.getByTestId("kpi-approved-spend")).toBeVisible();
    await expect(page.getByTestId("kpi-pending-review")).toBeVisible();
    await expect(page.getByTestId("kpi-blocked-anomalies")).toBeVisible();
    await expect(page.getByTestId("kpi-stp-rate")).toBeVisible();

    // 2. Open Command Palette (Ctrl+K), search Review Inbox and navigate to /inbox
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    const paletteInput = page.getByTestId("command-palette-input");
    await paletteInput.fill("Review Inbox");
    await paletteInput.press("Enter");
    await expect(page).toHaveURL(/\/inbox$/);

    // 3. Upload a receipt, upload the exact same receipt again -> Exact duplicate blocking -> 409 check -> override -> approved
    const fileInput = page.locator('input[aria-label="Upload receipt files"]');

    const firstCreatePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/expenses/") && res.request().method() === "POST" && res.status() === 201
    );
    await fileInput.setInputFiles({
      name: `receipt-${runTag}.png`,
      mimeType: "image/png",
      buffer: receiptPng,
    });
    const firstCreateRes = await firstCreatePromise;
    const firstExpense = (await firstCreateRes.json()) as { id: number };
    expect(firstExpense.id).toBeGreaterThan(0);

    // Second identical upload triggers Exact duplicate blocking flag
    const secondCreatePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/expenses/") && res.request().method() === "POST" && res.status() === 201
    );
    await fileInput.setInputFiles({
      name: `receipt-${runTag}-dup.png`,
      mimeType: "image/png",
      buffer: receiptPng,
    });
    const secondCreateRes = await secondCreatePromise;
    const duplicateExpense = (await secondCreateRes.json()) as {
      id: number;
      duplicate_of_id: number | null;
      policy_flags: { code: string; severity: string }[];
    };
    expect(duplicateExpense.duplicate_of_id).toBe(firstExpense.id);
    expect(duplicateExpense.policy_flags.some((f) => f.severity === "blocking")).toBeTruthy();

    // Verify Exact duplicate alert is rendered in the Review Inbox panel
    await expect(page.getByText(/Exact duplicate/i).first()).toBeVisible();

    // Verify direct un-overridden approval is blocked with HTTP 409 Conflict
    const adminToken = await page.evaluate(() => window.localStorage.getItem("zce_access_token"));
    expect(adminToken).toBeTruthy();
    const blockedRes = await request.patch(`${API_BASE}/api/v1/expenses/${duplicateExpense.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: { status: "approved" },
    });
    expect(blockedRes.status()).toBe(409);

    // Override via UI prompt with justification reason -> approved
    await page.getByRole("button", { name: /Override \(A\)/i }).click();
    const overridePrompt = page.getByTestId("override-prompt");
    await expect(overridePrompt).toBeVisible();
    await overridePrompt.locator("input").fill(`Verified distinct receipt for ${runTag}`);
    const approvePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/expenses/${duplicateExpense.id}`) &&
        res.request().method() === "PATCH" &&
        res.status() === 200
    );
    await overridePrompt.getByRole("button", { name: /Override & Approve/i }).click();
    const approvedBody = (await (await approvePromise).json()) as { status: string; override_reason: string };
    expect(approvedBody.status).toBe("approved");
    expect(approvedBody.override_reason).toContain(runTag);

    // 4. Ingest a Wave SMS from /integrations and verify it opens in /inbox
    await page.goto("/integrations");
    await expect(page.getByRole("heading", { name: /Zero-Click Integrations/i })).toBeVisible();
    const smsTextarea = page.locator("textarea").first();
    const uniqueRef = `T_E2E_${Date.now().toString().slice(-6)}`;
    await smsTextarea.fill(
      `Wave: Vous avez envoyé 15 000F à Station Total Ouakam. Frais: 150F. Nouveau solde: 84 850F. ID de transaction: ${uniqueRef}`
    );
    await page.getByRole("button", { name: "Ingest into Inbox" }).click();

    const smsResultCard = page.getByTestId("sms-ingest-result");
    await expect(smsResultCard).toBeVisible();
    await expect(smsResultCard).toContainText(/Station Total Ouakam/i);
    await smsResultCard.getByRole("link", { name: "Open in Review Inbox" }).click();

    await expect(page).toHaveURL(/\/inbox\?id=\d+/);
    await expect(page.locator('input[value="Station Total Ouakam"]').first()).toBeVisible();

    // 5. Generate Odoo Balanced CSV export from /exports and verify event in /audit
    await page.goto("/exports");
    await expect(page.getByRole("heading", { name: /Accounting & ERP Exports/i })).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("export-btn-odoo_csv").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/odoo_csv.*\.csv$/i);
    await expect(page.getByTestId("export-feedback")).toBeVisible();

    await page.goto("/audit");
    await expect(page.getByRole("heading", { name: /Immutable Audit Trail/i })).toBeVisible();
    await expect(page.locator("tbody").getByText("export.generated").first()).toBeVisible();
    await expect(page.locator("tbody").getByText("expense.approved_override").first()).toBeVisible();

    // 6. RBAC check: sign out, sign in as Employee -> /exports and /audit hidden & forbidden
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.fill("#email", "employee@zeroclick.local");
    await page.fill("#password", "Employee123!");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/inbox$/);

    const sidebarNav = page.locator('nav[aria-label="Main navigation"]').first();
    await expect(sidebarNav.locator('a[href="/exports"]')).toHaveCount(0);
    await expect(sidebarNav.locator('a[href="/audit"]')).toHaveCount(0);

    // Direct navigation to restricted routes must be denied by the API (403)
    await page.goto("/exports");
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText(
      /not permitted|Insufficient permissions|403/i
    );

    await page.goto("/audit");
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText(
      /not permitted|Insufficient permissions|403/i
    );
  });
});
