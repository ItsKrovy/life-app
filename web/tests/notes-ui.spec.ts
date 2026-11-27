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
  let reads = 0;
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
    else if (name.includes("loadJsonBlob")) {
      if (request?.data.pathname === "notes/data.json") reads++;
      result = {
        ok: true,
        envelope:
          request?.data.pathname === "notes/data.json" && cloud
            ? { data: cloud, updatedAt: cloud.updatedAt }
            : null,
      };
    } else if (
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
  await expect(page.getByText("Үүнийг толгойноосоо гарга.")).toBeVisible();
  const syncSwitch = page.getByRole("switch", { name: "Үүлэн синк", exact: true });
  await expect(syncSwitch).not.toBeChecked();
  await expect(page.getByRole("main").getByRole("button", { name: "Синк дахин хийх" })).toHaveCount(0);
  await page.getByRole("button", { name: "Шинэ тэмдэглэл", exact: true }).click();
  await page.getByLabel("тэмдэглэлийн нэр").fill("Weekend plans");
  await page
    .getByLabel("тэмдэглэлийн текст")
    .fill("Measure the shelf first.\nMaybe visit the hardware store.");
  await page.reload();
  await expect(page.getByLabel("тэмдэглэлийн нэр")).toHaveValue("Weekend plans");
  await expect(page.getByLabel("тэмдэглэлийн текст")).toHaveValue(/Measure the shelf first/);
  await expect(syncSwitch).not.toBeChecked();
  expect({ reads, writes }).toEqual({ reads: 0, writes: 0 });
  await syncSwitch.click();
  await expect(
    page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].body).toContain("Measure the shelf");
  expect(cloud!.notes[0].items).toEqual([]);
  await page.getByRole("button", { name: "Үзэх жагсаалтын элементийг нэмэх" }).click();
  await page.getByLabel("Бүтээмж", { exact: true }).fill("Storage boxes");
  await page.getByLabel("Их хэмжээ (зөвхөн сонголттой)").fill("2.5");
  await page.getByLabel("Нэгжийн үнэ (MNT, заавал бөглөхгүй)").fill("1200");
  await page
    .getByLabel("Худалдан авах холбоос (зөвчтэй)")
    .fill("https://shop.example/boxes?size=large");
  await page.getByRole("button", { name: "Бүтээгдэхүүн нэмэх", exact: true }).click();
  const purchaseLink = page.getByRole("link", {
    name: "Open purchase link for Storage boxes",
  });
  await expect(purchaseLink).toHaveAttribute(
    "href",
    "https://shop.example/boxes?size=large",
  );
  await expect(purchaseLink).toHaveAttribute("target", "_blank");
  await expect(purchaseLink).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByText(/Нийт тооцоолсон:/)).toContainText("3,000");
  await page
    .getByRole("checkbox", { name: "Mark Storage boxes бүрэн бүтэн" })
    .check();
  await expect(page.getByText("1 of 1 шалгасан")).toBeVisible();
  await expect(page.getByText(/Шалгаагүй:/)).toContainText("0.00");
  await page.getByRole("button", { name: "Засах Storage boxes" }).click();
  await expect(page.getByLabel("Худалдан авах холбоос (зөвчтэй)")).toHaveValue(
    "https://shop.example/boxes?size=large",
  );
  await page.getByLabel("Их хэмжээ (зөвхөн сонголттой)").fill("3");
  await page
    .getByLabel("Худалдан авах холбоос (зөвчтэй)")
    .fill("https://shop.example/boxes?size=small");
  await page.getByRole("button", { name: "Бүтээгдэхүүнийг хадгалах", exact: true }).click();
  await expect(page.getByText(/Нийт тооцоолсон:/)).toContainText("3,600");
  await page.getByRole("button", { name: "Үзэх жагсаалтын элементийг нэмэх" }).click();
  await page.getByLabel("Бүтээмж", { exact: true }).fill("Measure the wall");
  await page.getByRole("button", { name: "Бүтээгдэхүүн нэмэх", exact: true }).click();
  await expect(
    page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].items[1].unitPrice).toBeNull();
  expect(cloud!.notes[0].items[0].purchaseUrl).toBe(
    "https://shop.example/boxes?size=small",
  );
  await page.reload();
  await expect(page.getByLabel("тэмдэглэлийн нэр")).toHaveValue("Weekend plans");
  await expect(purchaseLink).toHaveAttribute(
    "href",
    "https://shop.example/boxes?size=small",
  );
  await expect(
    page.getByRole("checkbox", { name: "Mark Storage boxes бүрэн бус" }),
  ).toBeChecked();
  await expect(
    page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true }),
  ).toBeVisible();
  const beforeRead = writes;
  cloud = {
    ...cloud!,
    updatedAt: new Date(Date.now() + 1000).toISOString(),
    notes: [{ ...cloud!.notes[0], body: "Updated on another device" }],
  };
  await page.getByRole("main").getByRole("button", { name: "Синк дахин хийх", exact: true }).click();
  await expect(page.getByLabel("тэмдэглэлийн текст")).toHaveValue(
    "Updated on another device",
  );
  expect(writes).toBe(beforeRead);

  acceptWrites = false;
  await page.getByLabel("тэмдэглэлийн текст").fill("Keep this offline edit");
  await expect(
    page.getByText("Энэ төхөөрөмж дээр хадгалагдсан · синхронизац байхгүй.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("тэмдэглэлийн текст")).toHaveValue(
    "Keep this offline edit",
  );
  acceptWrites = true;
  await page
    .getByRole("button", { name: "Синк дахин хийх", exact: true })
    .last()
    .click();
  await expect(
    page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].body).toBe("Keep this offline edit");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "/tmp/life-notes-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Хасах Measure the wall" }).click();
  await page.getByRole("button", { name: "Засах Storage boxes" }).click();
  await page.getByLabel("Худалдан авах холбоос (зөвчтэй)").fill("");
  await page.getByRole("button", { name: "Бүтээгдэхүүнийг хадгалах", exact: true }).click();
  await expect(purchaseLink).toHaveCount(0);
  await expect(
    page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes[0].items[0].purchaseUrl).toBe("");
  await expect(page.getByText("1 of 1 шалгасан")).toBeVisible();
  await syncSwitch.click();
  const beforeLocalEdit = { reads, writes };
  await page.getByLabel("тэмдэглэлийн текст").fill("Measure a second shelf");
  await page.reload();
  await expect(syncSwitch).not.toBeChecked();
  await expect(page.getByLabel("тэмдэглэлийн текст")).toHaveValue("Measure a second shelf");
  expect({ reads, writes }).toEqual(beforeLocalEdit);
  expect(cloud!.notes[0].body).toBe("Keep this offline edit");
  const previousCloud = cloud!;
  cloud = { ...previousCloud, notes: [{ ...previousCloud.notes[0], body: "Cloud-only edit" }] };
  await syncSwitch.click();
  const conflict = page.getByRole("dialog", { name: "Зөрүүтэй Notes copies" });
  await conflict.getByRole("button", { name: "Үүлэн синкийг унтраах", exact: true }).click();
  await expect(conflict).toBeHidden();
  await expect(syncSwitch).not.toBeChecked();
  await expect(page.getByLabel("тэмдэглэлийн текст")).toHaveValue("Measure a second shelf");
  expect(cloud.notes[0].body).toBe("Cloud-only edit");
  expect(writes).toBe(beforeLocalEdit.writes);
  cloud = previousCloud;
  await syncSwitch.click();
  await expect(page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true })).toBeVisible();
  expect(cloud!.notes[0].body).toBe("Measure a second shelf");
  await page.getByRole("button", { name: "Устгах Weekend plans" }).click();
  await page.getByRole("button", { name: "Санах тэмдэглэл", exact: true }).click();
  await expect(page.getByLabel("тэмдэглэлийн нэр")).toHaveValue("Weekend plans");
  await page.getByRole("button", { name: "Устгах Weekend plans" }).click();
  await page.getByRole("button", { name: "Тэмдэглэл устгах", exact: true }).click();
  await expect(page.getByText("Үүнийг толгойноосоо гарга.")).toBeVisible();
  await expect(
    page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true }),
  ).toBeVisible();
  expect(cloud!.notes).toEqual([]);
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Нээх Тэмдэглэл", exact: true }),
  ).toBeVisible();
});
