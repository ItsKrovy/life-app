import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import type { NotesData } from "../src/modules/notes/lib/types";

test("notes support text, priced checklists, edits, reloads, remote refresh and deletion on mobile", async ({
  page,
  context,
}) => {
  await context.addCookies([
    {
      name: "life_session",
      value: createHash("sha256")
        .update("mnt-session-v1:fixture-password")
        .digest("hex"),
      url: "http://127.0.0.1:3102",
      httpOnly: true,
    },
  ]);
  let cloud: NotesData | null = null;
  let writes = 0;
  let acceptWrites = true;
  await page.route("**/_serverFn/**", async (route) => {
    const url = new URL(route.request().url());
    const name = Buffer.from(
      url.pathname.split("/").pop()!,
      "base64url",
    ).toString();
    if (!name.includes("/lib/blob.functions")) {
      await route.continue();
      return;
    }
    const payload =
      route.request().postData() ?? url.searchParams.get("payload");
    const request = payload
      ? (fromJSON(JSON.parse(payload)) as {
          data: { pathname?: string; value?: NotesData };
        })
      : null;
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus"))
      result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob"))
      result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob"))
      result = {
        ok: true,
        envelope:
          request?.data.pathname === "notes/data.json" && cloud
            ? { data: cloud, updatedAt: cloud.updatedAt }
            : null,
      };
    else if (
      name.includes("saveJsonBlob") &&
      request?.data.pathname === "notes/data.json"
    ) {
      writes++;
      if (acceptWrites) {
        cloud = request.data.value!;
        result = { ok: true, value: cloud, updatedAt: cloud.updatedAt };
      } else result = { ok: false, error: "Storage unavailable" };
    } else {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-tss-serialized": "true",
      },
      body: JSON.stringify(
        toCrossJSON({ result, error: undefined, context: {} }),
      ),
    });
  });
  await page.goto("/notes");
  await expect(page.getByText("Get it out of your head.")).toBeVisible();
  expect(writes).toBe(0);
  await page.getByRole("button", { name: "New note", exact: true }).click();
  await page.getByLabel("Note title").fill("Weekend plans");
  await page
    .getByLabel("Note text")
    .fill("Measure the shelf first.\nMaybe visit the hardware store.");
  await expect(
    page.getByText("All notes synced", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].body).toContain("Measure the shelf");
  expect(cloud!.notes[0].items).toEqual([]);
  await page.getByRole("button", { name: "Add checklist item" }).click();
  await page.getByLabel("Item", { exact: true }).fill("Storage boxes");
  await page.getByLabel("Quantity (optional)").fill("2.5");
  await page.getByLabel("Unit price (MNT, optional)").fill("1200");
  await page
    .getByLabel("Purchase link (optional)")
    .fill("https://shop.example/boxes?size=large");
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  const purchaseLink = page.getByRole("link", {
    name: "Open purchase link for Storage boxes",
  });
  await expect(purchaseLink).toHaveAttribute(
    "href",
    "https://shop.example/boxes?size=large",
  );
  await expect(purchaseLink).toHaveAttribute("target", "_blank");
  await expect(purchaseLink).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByText(/Estimated total:/)).toContainText("3,000");
  await page
    .getByRole("checkbox", { name: "Mark Storage boxes complete" })
    .check();
  await expect(page.getByText("1 of 1 checked")).toBeVisible();
  await expect(page.getByText(/Unchecked:/)).toContainText("0.00");
  await page.getByRole("button", { name: "Edit Storage boxes" }).click();
  await expect(page.getByLabel("Purchase link (optional)")).toHaveValue(
    "https://shop.example/boxes?size=large",
  );
  await page.getByLabel("Quantity (optional)").fill("3");
  await page
    .getByLabel("Purchase link (optional)")
    .fill("https://shop.example/boxes?size=small");
  await page.getByRole("button", { name: "Save item", exact: true }).click();
  await expect(page.getByText(/Estimated total:/)).toContainText("3,600");
  await page.getByRole("button", { name: "Add checklist item" }).click();
  await page.getByLabel("Item", { exact: true }).fill("Measure the wall");
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await expect(
    page.getByText("All notes synced", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].items[1].unitPrice).toBeNull();
  expect(cloud!.notes[0].items[0].purchaseUrl).toBe(
    "https://shop.example/boxes?size=small",
  );
  await page.reload();
  await expect(page.getByLabel("Note title")).toHaveValue("Weekend plans");
  await expect(purchaseLink).toHaveAttribute(
    "href",
    "https://shop.example/boxes?size=small",
  );
  await expect(
    page.getByRole("checkbox", { name: "Mark Storage boxes incomplete" }),
  ).toBeChecked();
  await expect(
    page.getByText("All notes synced", { exact: true }),
  ).toBeVisible();
  const beforeRead = writes;
  cloud = {
    ...cloud!,
    updatedAt: new Date(Date.now() + 1000).toISOString(),
    notes: [{ ...cloud!.notes[0], body: "Updated on another device" }],
  };
  await page.getByRole("main").getByRole("button", { name: "Retry sync", exact: true }).click();
  await expect(page.getByLabel("Note text")).toHaveValue(
    "Updated on another device",
  );
  expect(writes).toBe(beforeRead);

  acceptWrites = false;
  await page.getByLabel("Note text").fill("Keep this offline edit");
  await expect(
    page.getByText("Saved on this device · sync unavailable.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Note text")).toHaveValue(
    "Keep this offline edit",
  );
  acceptWrites = true;
  await page
    .getByRole("button", { name: "Retry sync", exact: true })
    .last()
    .click();
  await expect(
    page.getByText("All notes synced", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].body).toBe("Keep this offline edit");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "/tmp/life-notes-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Remove Measure the wall" }).click();
  await page.getByRole("button", { name: "Edit Storage boxes" }).click();
  await page.getByLabel("Purchase link (optional)").fill("");
  await page.getByRole("button", { name: "Save item", exact: true }).click();
  await expect(purchaseLink).toHaveCount(0);
  await expect(
    page.getByText("All notes synced", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].items[0].purchaseUrl).toBe("");
  await expect(page.getByText("1 of 1 checked")).toBeVisible();
  await page.getByRole("button", { name: "Delete Weekend plans" }).click();
  await page.getByRole("button", { name: "Keep note", exact: true }).click();
  await expect(page.getByLabel("Note title")).toHaveValue("Weekend plans");
  await page.getByRole("button", { name: "Delete Weekend plans" }).click();
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await expect(page.getByText("Get it out of your head.")).toBeVisible();
  await expect(
    page.getByText("All notes synced", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes).toEqual([]);
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Open Notes & thoughts", exact: true }),
  ).toBeVisible();
});
