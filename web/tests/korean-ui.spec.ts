import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
test("weekly score can be recorded, edited, persisted and deleted", async ({page,context}) => {
  await context.addCookies([{name:"life_session",value:createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),url:"http://127.0.0.1:3102",httpOnly:true}]);
  await context.addInitScript(() => {
    if (!localStorage.getItem("life:korean-grades-v1")) localStorage.setItem("life:korean-grades-v1",JSON.stringify({updatedAt:"",grades:[]}));
  });
  await page.goto("/korean/grades");
  await page.getByLabel("Date in the week").fill("2026-10-06");
  await page.getByLabel("Score",{exact:true}).fill("18.5");
  await page.getByLabel("Maximum score").fill("20");
  await page.getByLabel("Notes (optional)").fill("Weekly class test");
  await page.getByRole("button",{name:"Save score",exact:true}).click();
  await expect(page.getByRole("article")).toContainText("Week of 2026-10-05");
  await expect(page.getByRole("article")).toContainText("18.5 / 20");
  await page.reload();
  await expect(page.getByRole("article")).toContainText("Weekly class test");
  await page.getByRole("button",{name:"Edit",exact:true}).click();
  await page.getByLabel("Score",{exact:true}).fill("19");
  await page.getByRole("button",{name:"Update score",exact:true}).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("article")).toContainText("19 / 20");
  page.once("dialog",dialog => dialog.accept());
  await page.getByRole("button",{name:"Delete",exact:true}).click();
  await expect(page.getByText("No grades yet.",{exact:false})).toBeVisible();
});
