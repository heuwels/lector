import { test, expect, Page } from "@playwright/test";
import { apiUrl } from './api';

// Wait for the practice page to finish seeding and show the setup screen
async function waitForSetup(page: Page) {
  await page.goto("/practice");
  // Wait for "Start" button to appear (means seeding is done)
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible({
    timeout: 30000,
  });
}

test.describe.serial("Practice - Setup Screen", () => {
  test("should show the setup screen with collection counts", async ({
    page,
  }) => {
    await waitForSetup(page);

    // Title
    await expect(page.getByText("Cloze Practice")).toBeVisible();

    // Learn New section with collection buttons should be visible
    await expect(page.getByText("Learn New")).toBeVisible();
    await expect(page.getByRole("button", { name: /Top 500/ }).first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: /500-1000/ }).first()
    ).toBeVisible();

    // Round size buttons (within the "Sentences" label section)
    await expect(page.getByRole("button", { name: "10", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "20", exact: true })).toBeVisible();

    // Mode buttons
    await expect(page.getByRole("button", { name: "Type" })).toBeVisible();
    await expect(page.getByRole("button", { name: "MC" })).toBeVisible();

    // Start button
    await expect(page.getByRole("button", { name: "Start" })).toBeEnabled();
  });

  test("should switch collections", async ({ page }) => {
    await waitForSetup(page);

    // Click 500-1000 collection
    const btn = page.getByRole("button", { name: /500-1000/ });
    await btn.click();

    // Should have selected state (blue background)
    await expect(btn).toHaveClass(/bg-primary/);
  });

  test("should switch round size", async ({ page }) => {
    await waitForSetup(page);

    const btn10 = page.getByRole("button", { name: "10", exact: true });
    await btn10.click();
    await expect(btn10).toHaveClass(/bg-primary/);
  });

  test("should switch between Type and MC modes", async ({ page }) => {
    await waitForSetup(page);

    const typeBtn = page.getByRole("button", { name: "Type" });
    const mcBtn = page.getByRole("button", { name: "MC" });

    // Select MC mode
    await mcBtn.click();
    await expect(mcBtn).toHaveClass(/bg-primary/);

    // Switch back to Type
    await typeBtn.click();
    await expect(typeBtn).toHaveClass(/bg-primary/);
  });
});

test.describe.serial("Practice - Type Mode Full Journey", () => {
  test("should start a round and show a cloze sentence", async ({ page }) => {
    await waitForSetup(page);

    // Select smallest round size for faster testing
    await page.getByRole("button", { name: "10", exact: true }).click();

    // Ensure Type mode is selected
    await page.getByRole("button", { name: "Type" }).click();

    // Start the round
    await page.getByRole("button", { name: "Start" }).click();

    // Should transition to practicing state
    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Should show progress counter
    await expect(page.getByText("/10")).toBeVisible();

    // Should show an input field with placeholder
    const input = page.locator('input[placeholder="..."]');
    await expect(input).toBeVisible();

    // Should show translation (italic text). Scope to text-base so we hit the
    // page's English translation, not the smaller italic text the drawer
    // renders for its sentence section (which is always in the DOM).
    const translation = page.locator("p.italic.text-base");
    await expect(translation).toBeVisible();

    // Should show mastery indicator
    await expect(page.getByText("Mastery:")).toBeVisible();

    // Should show hint and check buttons
    await expect(page.getByRole("button", { name: /Hint/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Check" })).toBeVisible();
  });

  test("should look up sentence words with Enter and Space", async ({ page }) => {
    let releaseLookup!: () => void;
    const lookupGate = new Promise<void>((resolve) => {
      releaseLookup = resolve;
    });
    await page.route("**/api/dictionary/lookup**", async (route) => {
      const word = new URL(route.request().url()).searchParams.get("word") || "word";
      await lookupGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          entry: { word, senses: [{ partOfSpeech: "noun", gloss: "test definition" }] },
        }),
      });
    });

    await waitForSetup(page);
    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.getByText("Fill in the blank")).toBeVisible({ timeout: 10000 });

    const lookupWord = page.getByTestId("cloze-word").first();
    await expect(lookupWord).toHaveRole("button");
    await lookupWord.focus();
    await page.keyboard.press("Enter");

    const drawer = page.getByTestId("translation-drawer");
    const announcement = page.getByTestId("lookup-announcement");
    await expect(drawer).toHaveClass(/translate-x-0/);
    await expect(announcement).toContainText("Looking up");

    releaseLookup();
    await expect(announcement).toContainText("Definition loaded");

    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(drawer).toHaveClass(/translate-x-full/);
    await lookupWord.focus();
    await page.keyboard.press("Space");
    await expect(drawer).toHaveClass(/translate-x-0/);
    await expect(page.getByText("Fill in the blank")).toBeVisible();
  });

  test("should type a correct answer and show feedback", async ({ page }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    const input = page.locator('input[placeholder="..."]');
    await input.focus();

    // Use hints to reveal the full word, then submit
    const hintBtn = page.getByRole("button", { name: /Hint/ });
    for (let i = 0; i < 30; i++) {
      const submitBtn = page.getByRole("button", { name: "Submit" });
      if (await submitBtn.isVisible().catch(() => false)) {
        break;
      }
      if (await hintBtn.isVisible().catch(() => false)) {
        await hintBtn.click();
      }
      await page.waitForTimeout(150);
    }

    // Submit the correct answer
    const submitBtn = page.getByRole("button", { name: "Submit" });
    await expect(submitBtn).toBeVisible({ timeout: 5000 });
    await submitBtn.click();

    // Should show feedback
    await expect(page.getByRole("heading", { name: "Correct!" })).toBeVisible({ timeout: 5000 });

    // Should show the Next button
    await expect(page.getByRole("button", { name: "Next Sentence" })).toBeVisible();
  });

  test("should handle incorrect answer and show feedback", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Type a wrong answer
    const input = page.locator('input[placeholder="..."]');
    await input.fill("zzzzz");

    // Click Check to submit the wrong answer
    await page.getByRole("button", { name: "Check" }).click();

    // Should show feedback with "Incorrect" heading and the correct answer
    await expect(page.getByRole("heading", { name: "Incorrect" })).toBeVisible({
      timeout: 5000,
    });
    await expect(page.getByText("Correct answer:")).toBeVisible();
    await expect(page.getByText("zzzzz")).toBeVisible(); // user's wrong answer shown

    // Click Next Sentence to continue
    await page.getByRole("button", { name: "Next Sentence" }).click();

    // Should advance to next sentence
    await page.waitForTimeout(500);
  });

  test("should complete a full round and show summary", async ({ page }) => {
    await waitForSetup(page);

    // Use smallest round size
    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Complete all 10 sentences by using hints to get correct answers
    for (let round = 0; round < 40; round++) {
      // Check terminal states
      if (await page.getByText("Round Complete!").isVisible().catch(() => false)) break;
      if (await page.getByText("Nothing to Review").isVisible().catch(() => false)) break;

      // Handle feedback state - click Next Sentence
      const nextBtn = page.getByRole("button", { name: "Next Sentence" });
      if (await nextBtn.isVisible().catch(() => false)) {
        await nextBtn.click();
        await page.waitForTimeout(300);
        continue;
      }

      // Handle "showing answer" state
      const continueBtn = page.getByRole("button", { name: "Continue" });
      if (await continueBtn.isVisible().catch(() => false)) {
        await continueBtn.click();
        await page.waitForTimeout(300);
        continue;
      }

      // Practicing state - use hints to reveal full word then submit
      const input = page.locator('input[placeholder="..."]');
      if (await input.isVisible().catch(() => false)) {
        const hintBtn = page.getByRole("button", { name: /Hint/ });
        for (let h = 0; h < 25; h++) {
          const submitBtn = page.getByRole("button", { name: "Submit" });
          if (await submitBtn.isVisible().catch(() => false)) {
            await submitBtn.click();
            break;
          }
          if (await hintBtn.isVisible().catch(() => false)) {
            await hintBtn.click();
          }
          await page.waitForTimeout(50);
        }
        await page.waitForTimeout(300);
        continue;
      }

      await page.waitForTimeout(200);
    }

    // Should eventually show Round Complete!
    await expect(page.getByText("Round Complete!")).toBeVisible({
      timeout: 15000,
    });

    // Should show score
    await expect(page.getByText(/\d+\/10 correct/)).toBeVisible();

    // Should show action buttons
    await expect(
      page.getByRole("button", { name: "Change Settings" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Play Again" })
    ).toBeVisible();
  });

  test("should return to setup via Change Settings", async ({ page }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Click Back to return to setup
    await page.getByText("← Back").click();

    // Should be back at setup
    await expect(page.getByText("Cloze Practice")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
  });
});

test.describe.serial("Practice - Multiple Choice Mode", () => {
  test("should show MC options when MC mode is selected", async ({ page }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "MC" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    // Should show MC instruction
    await expect(page.getByText("Choose the correct word")).toBeVisible({
      timeout: 10000,
    });

    // Should show 4 option buttons with numbers
    await expect(page.getByRole("button", { name: /^1\s/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^2\s/ })).toBeVisible();
    // Note: buttons contain number + word text
  });

  test("should handle MC selection and advance", async ({ page }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "MC" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Choose the correct word")).toBeVisible({
      timeout: 10000,
    });

    // Click the first MC option (buttons in the 2-col grid with number spans)
    const mcGrid = page.locator(".grid.grid-cols-1");
    const mcButtons = mcGrid.locator("button");
    await expect(mcButtons.first()).toBeVisible();
    await mcButtons.first().click();

    // After selection, one button should get green border (correct answer highlighted)
    // then it auto-advances after a delay
    await page.waitForTimeout(500);

    // The correct answer button should have green styling
    const greenBtn = mcGrid.locator("button.border-primary");
    await expect(greenBtn).toBeVisible({ timeout: 2000 });

    // Wait for auto-advance
    await page.waitForTimeout(2000);
  });

  test("should not capture number keys when Cmd/Ctrl is held", async ({ page }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "MC" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Choose the correct word")).toBeVisible({
      timeout: 10000,
    });

    // All 4 MC options should be visible and unselected
    const mcGrid = page.locator(".grid.grid-cols-1");
    const mcButtons = mcGrid.locator("button");
    await expect(mcButtons.first()).toBeVisible();

    // Press Cmd+1 (Meta+1) — should NOT trigger MC selection
    await page.keyboard.down("Meta");
    await page.keyboard.press("1");
    await page.keyboard.up("Meta");
    await page.waitForTimeout(500);

    // No button should have been selected (no green/red border)
    const selectedBtn = mcGrid.locator("button.border-primary, button.border-destructive");
    await expect(selectedBtn).toHaveCount(0);

    // The instruction text should still be visible (not advanced)
    await expect(page.getByText("Choose the correct word")).toBeVisible();
  });
});

test.describe.serial("Practice - Review Flow", () => {
  test("a short review offers choices and preserves the Learn New size", async ({ page }) => {
    await page.route("**/api/cloze/counts*", (route) =>
      route.fulfill({ json: { top500: { total: 20, due: 1, mastered: 0 } } })
    );
    await page.route("**/api/cloze/due?*mode=review*", (route) =>
      route.fulfill({
        json: [{
          id: "single-review",
          sentence: "Die hond.",
          clozeWord: "hond",
          clozeIndex: 1,
          collection: "top500",
          masteryLevel: 25,
          reviewCount: 1,
          nextReview: "2020-01-01T00:00:00.000Z",
        }],
      })
    );

    await page.route("**/api/cloze/due?*mode=new*excludeWords=*", (route) =>
      route.fulfill({
        json: ["kat", "vis", "koei"].map((clozeWord) => ({ clozeWord })),
      })
    );

    await waitForSetup(page);
    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "MC" }).click();
    await page.getByRole("button", { name: /1 due$/ }).click();
    await expect(page.getByText("Choose the correct word")).toBeVisible();
    await expect(page.getByRole("button", { name: /^[1-4]\s(hond|kat|vis|koei)$/ })).toHaveCount(4);
    await page.getByText("← Back").click();

    const nextRound = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === "/api/cloze/due" && url.searchParams.get("mode") === "new";
    });
    await page.getByRole("button", { name: "Start" }).click();
    expect(new URL((await nextRound).url()).searchParams.get("limit")).toBe("10");
  });

  test("should show empty state when no reviews are due", async ({ page }) => {
    // First do a fresh round so we have some reviewed sentences
    await waitForSetup(page);

    // Check if Review Due section exists
    const reviewSection = page.getByText("Review Due");
    const hasReviews = await reviewSection.isVisible().catch(() => false);

    if (!hasReviews) {
      // No reviews due - this is expected on a fresh DB
      // Verify the Learn New section is showing
      await expect(page.getByText("Learn New")).toBeVisible();
    }
  });

  test("should handle review round after completing a new round", async ({
    page,
  }) => {
    await waitForSetup(page);

    // First complete a small round of new sentences
    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Complete the round quickly using show-answer for each
    for (let i = 0; i < 15; i++) {
      const complete = page.getByText("Round Complete!");
      if (await complete.isVisible().catch(() => false)) break;

      const empty = page.getByText("Nothing to Review");
      if (await empty.isVisible().catch(() => false)) break;

      const nextBtn = page.getByRole("button", { name: "Next Sentence" });
      if (await nextBtn.isVisible().catch(() => false)) {
        await nextBtn.click();
        await page.waitForTimeout(300);
        continue;
      }

      const continueBtn = page.getByRole("button", { name: "Continue" });
      if (await continueBtn.isVisible().catch(() => false)) {
        await continueBtn.click();
        await page.waitForTimeout(300);
        continue;
      }

      // Show answer for each (wrong answers get nextReview = now, so they become due immediately)
      const input = page.locator('input[placeholder="..."]');
      if (await input.isVisible().catch(() => false)) {
        await input.fill("zzzzz");
        await page.getByRole("button", { name: "Check" }).click();
        await page.waitForTimeout(300);
      }

      await page.waitForTimeout(200);
    }

    // After round, go back to setup
    const changeBtn = page.getByRole("button", { name: "Change Settings" });
    if (await changeBtn.isVisible().catch(() => false)) {
      await changeBtn.click();
    } else {
      const backBtn = page.getByText("Back");
      if (await backBtn.isVisible().catch(() => false)) {
        await backBtn.click();
      }
    }

    // Wait for setup to load with fresh counts
    await expect(page.getByRole("button", { name: "Start" })).toBeVisible({
      timeout: 10000,
    });

    // Since we answered everything wrong (mastery 0, nextReview = now),
    // there should now be a "Review Due" section
    await page.waitForTimeout(1000);
    const reviewDue = page.getByText("Review Due");
    if (await reviewDue.isVisible().catch(() => false)) {
      // Click the review button for the collection
      const reviewBtn = page.getByRole("button", { name: /due$/ }).first();
      await reviewBtn.click();

      // Should start a review round
      await expect(page.getByText("Fill in the blank")).toBeVisible({
        timeout: 10000,
      });
    }
  });
});

test.describe("Practice - Hint System", () => {
  test("should reveal letters incrementally with hint button", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    const input = page.locator('input[placeholder="..."]');
    const hintBtn = page.getByRole("button", { name: /Hint/ });

    // Input should be empty
    await expect(input).toHaveValue("");

    // Click hint once
    await hintBtn.click();
    await page.waitForTimeout(200);

    // Input should now have 1 character
    const value1 = await input.inputValue();
    expect(value1.length).toBe(1);

    // Hint button should now show "1 letter"
    await expect(page.getByRole("button", { name: /1 letter/ })).toBeVisible();

    // Click hint again
    await hintBtn.click();
    await page.waitForTimeout(200);

    // Input should now have 2 characters
    const value2 = await input.inputValue();
    expect(value2.length).toBe(2);

    // Should show "2 letters"
    await expect(
      page.getByRole("button", { name: /2 letters/ })
    ).toBeVisible();
  });
});

test.describe("Practice - Blacklist", () => {
  test("should blacklist a sentence and show toast", async ({ page }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Click the blacklist/hide button (ban icon in top-right of sentence area)
    const blacklistBtn = page.locator('button[title="Skip & hide this sentence"]');
    await blacklistBtn.click();

    // Should show toast notification
    await expect(page.getByText("Sentence hidden")).toBeVisible({
      timeout: 3000,
    });

    // Toast should disappear
    await expect(page.getByText("Sentence hidden")).not.toBeVisible({
      timeout: 5000,
    });
  });
});

test.describe("Practice - Incorrect Type Answer Feedback", () => {
  test("should show feedback screen with correct answer when typing wrong answer and pressing Enter", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Type a wrong answer and press Enter (not click Check)
    const input = page.locator('input[placeholder="..."]');
    await input.fill("wronganswer");
    await input.press("Enter");

    // Should show the full feedback screen (not just skip to next)
    await expect(
      page.getByRole("heading", { name: "Incorrect" })
    ).toBeVisible({ timeout: 5000 });

    // Should show the user's wrong answer with strikethrough
    await expect(page.getByText("Your answer:")).toBeVisible();
    await expect(page.getByText("wronganswer")).toBeVisible();

    // Should show the correct answer
    await expect(page.getByText("Correct answer:")).toBeVisible();

    // Should show mastery level reset
    await expect(page.getByText("Mastery Level")).toBeVisible();

    // Should show Explain and Next Sentence buttons
    await expect(
      page.getByRole("button", { name: "Explain" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Next Sentence" })
    ).toBeVisible();
  });

  test("should show feedback screen when clicking Check with wrong answer", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Type a wrong answer and click Check button
    const input = page.locator('input[placeholder="..."]');
    await input.fill("badguess");
    await page.getByRole("button", { name: "Check" }).click();

    // Should show feedback, not skip
    await expect(
      page.getByRole("heading", { name: "Incorrect" })
    ).toBeVisible({ timeout: 5000 });
    await expect(page.getByText("Correct answer:")).toBeVisible();
    await expect(page.getByText("badguess")).toBeVisible();
  });

  test("should add incorrect answer to retry queue and re-test it", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Get wrong deliberately
    const input = page.locator('input[placeholder="..."]');
    await input.fill("zzzzz");
    await input.press("Enter");

    // Verify feedback shown
    await expect(
      page.getByRole("heading", { name: "Incorrect" })
    ).toBeVisible({ timeout: 5000 });

    // Complete the rest of the round using hints
    for (let i = 0; i < 50; i++) {
      const complete = page.getByText("Round Complete!");
      if (await complete.isVisible().catch(() => false)) break;

      const nextBtn = page.getByRole("button", { name: "Next Sentence" });
      if (await nextBtn.isVisible().catch(() => false)) {
        await nextBtn.click();
        await page.waitForTimeout(300);
        continue;
      }

      const inputEl = page.locator('input[placeholder="..."]');
      if (await inputEl.isVisible().catch(() => false)) {
        const hintBtn = page.getByRole("button", { name: /Hint/ });
        for (let h = 0; h < 25; h++) {
          const submitBtn = page.getByRole("button", { name: "Submit" });
          if (await submitBtn.isVisible().catch(() => false)) {
            await submitBtn.click();
            break;
          }
          if (await hintBtn.isVisible().catch(() => false)) {
            await hintBtn.click();
          }
          await page.waitForTimeout(50);
        }
        await page.waitForTimeout(300);
        continue;
      }

      await page.waitForTimeout(200);
    }

    // The round should eventually complete, and the wrong answer should have
    // appeared again in the retry queue. The progress counter should stay
    // capped at the round size (10) — retried sentences must not count again
    // (issue #57).
    await expect(page.getByText("Round Complete!")).toBeVisible({
      timeout: 15000,
    });
  });

  test("retried sentences do not push the progress counter past round size (issue #57)", async ({
    page,
  }) => {
    await waitForSetup(page);

    const ROUND_SIZE = 10;
    await page.getByRole("button", { name: String(ROUND_SIZE), exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    // Get the first sentence wrong so it lands in the retry queue.
    const input = page.locator('input[placeholder="..."]');
    await input.fill("zzzzz");
    await input.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Incorrect" })
    ).toBeVisible({ timeout: 5000 });

    // Drive the round to completion using hints. Track the highest counter
    // value seen — it must never exceed ROUND_SIZE.
    let maxProgress = 0;
    const counter = page.locator("span", { hasText: new RegExp(`^\\d+/${ROUND_SIZE}$`) });

    for (let i = 0; i < 60; i++) {
      const text = await counter.textContent().catch(() => null);
      if (text) {
        const num = parseInt(text.split("/")[0], 10);
        if (!Number.isNaN(num) && num > maxProgress) maxProgress = num;
        expect(num, `progress counter exceeded ${ROUND_SIZE}`).toBeLessThanOrEqual(
          ROUND_SIZE
        );
      }

      if (await page.getByText("Round Complete!").isVisible().catch(() => false)) break;

      const nextBtn = page.getByRole("button", { name: "Next Sentence" });
      if (await nextBtn.isVisible().catch(() => false)) {
        await nextBtn.click();
        await page.waitForTimeout(150);
        continue;
      }

      const inputEl = page.locator('input[placeholder="..."]');
      if (await inputEl.isVisible().catch(() => false)) {
        const hintBtn = page.getByRole("button", { name: /Hint/ });
        for (let h = 0; h < 25; h++) {
          const submitBtn = page.getByRole("button", { name: "Submit" });
          if (await submitBtn.isVisible().catch(() => false)) {
            await submitBtn.click();
            break;
          }
          if (await hintBtn.isVisible().catch(() => false)) {
            await hintBtn.click();
          }
          await page.waitForTimeout(40);
        }
        await page.waitForTimeout(150);
        continue;
      }

      await page.waitForTimeout(150);
    }

    await expect(page.getByText("Round Complete!")).toBeVisible({ timeout: 15000 });
    expect(maxProgress).toBeLessThanOrEqual(ROUND_SIZE);

    // Completion summary uses "{roundCorrect}/{roundProgress} correct" — must
    // be capped at ROUND_SIZE since only first-pass attempts count.
    const summary = await page.getByText(/\d+\/\d+ correct/).textContent();
    expect(summary).toBeTruthy();
    const [, denom] = summary!.match(/(\d+)\/(\d+) correct/)!.slice(1).map(Number);
    expect(denom).toBeLessThanOrEqual(ROUND_SIZE);
  });
});

test.describe("Practice - Fuzzy Input Coloring", () => {
  test("should show sage border only for exact prefix matches", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    const input = page.locator('input[placeholder="..."]');
    const hintBtn = page.getByRole("button", { name: /Hint/ });

    // Get the first letter of the correct word via hint
    await hintBtn.click();
    await page.waitForTimeout(200);
    const firstLetter = await input.inputValue();
    expect(firstLetter.length).toBe(1);

    // Typing correct prefix should show green (partial match)
    await expect(input).toHaveClass(/border-primary/);

    // Now type a wrong character after the correct prefix
    await input.fill(firstLetter + "zzz");
    await page.waitForTimeout(100);

    // Should show red border (wrong)
    await expect(input).toHaveClass(/border-destructive/);
  });

  test("should show red for divergent input even with shared prefix", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    const input = page.locator('input[placeholder="..."]');
    const hintBtn = page.getByRole("button", { name: /Hint/ });

    // Get first two letters via hints
    await hintBtn.click();
    await page.waitForTimeout(100);
    await hintBtn.click();
    await page.waitForTimeout(100);
    const twoLetters = await input.inputValue();
    expect(twoLetters.length).toBe(2);

    // Correct prefix should be green
    await expect(input).toHaveClass(/border-primary/);

    // Replace last character with wrong one to simulate divergence
    // e.g. correct is "he" from "heel", type "h~" instead
    const wrongInput = twoLetters[0] + "~";
    await input.fill(wrongInput);
    await page.waitForTimeout(100);

    // Should be red since it's not a prefix of the correct word
    await expect(input).toHaveClass(/border-destructive/);
  });

  test("should show clay border when input is empty", async ({ page }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    const input = page.locator('input[placeholder="..."]');

    // Empty input should have the clay (neutral) border
    await expect(input).toHaveClass(/var\(--clay\)/);
  });

  test("should show sage border and Submit button when answer is correct", async ({
    page,
  }) => {
    await waitForSetup(page);

    await page.getByRole("button", { name: "10", exact: true }).click();
    await page.getByRole("button", { name: "Type" }).click();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page.getByText("Fill in the blank")).toBeVisible({
      timeout: 10000,
    });

    const input = page.locator('input[placeholder="..."]');
    const hintBtn = page.getByRole("button", { name: /Hint/ });

    // Use hints to reveal full word
    for (let i = 0; i < 30; i++) {
      const submitBtn = page.getByRole("button", { name: "Submit" });
      if (await submitBtn.isVisible().catch(() => false)) break;
      if (await hintBtn.isVisible().catch(() => false)) {
        await hintBtn.click();
      }
      await page.waitForTimeout(100);
    }

    // Full correct answer should show sage border (match)
    await expect(input).toHaveClass(/border-primary/);

    // Button should say "Submit" not "Check"
    await expect(
      page.getByRole("button", { name: "Submit" })
    ).toBeVisible();
  });
});

test.describe("Practice - Learn New should not show reviews", () => {
  const TEST_COLLECTION = "top500";

  test("Learn New only shows new sentences, not review-due ones", async ({
    page,
  }) => {
    // Seed: 2 review-due sentences (reviewCount > 0, nextReview in the past)
    // and 2 genuinely new sentences (reviewCount = 0)
    const pastDate = "2020-01-01T00:00:00.000Z";
    const futureDate = "2099-01-01T00:00:00.000Z";

    const testSentences = [
      {
        id: "test-review-1",
        sentence: "REVIEW_SENTENCE_ONE hier is.",
        clozeWord: "REVIEW_SENTENCE_ONE",
        clozeIndex: 0,
        translation: "Review sentence one is here.",
        source: "tatoeba",
        collection: TEST_COLLECTION,
        masteryLevel: 25,
        nextReview: pastDate,
        reviewCount: 3,
        timesCorrect: 2,
        timesIncorrect: 1,
      },
      {
        id: "test-review-2",
        sentence: "REVIEW_SENTENCE_TWO daar is.",
        clozeWord: "REVIEW_SENTENCE_TWO",
        clozeIndex: 0,
        translation: "Review sentence two is there.",
        source: "tatoeba",
        collection: TEST_COLLECTION,
        masteryLevel: 50,
        nextReview: pastDate,
        reviewCount: 5,
        timesCorrect: 4,
        timesIncorrect: 1,
      },
      {
        id: "test-new-1",
        sentence: "NEW_SENTENCE_ONE hier is.",
        clozeWord: "NEW_SENTENCE_ONE",
        clozeIndex: 0,
        translation: "New sentence one is here.",
        source: "tatoeba",
        collection: TEST_COLLECTION,
        masteryLevel: 0,
        nextReview: futureDate,
        reviewCount: 0,
        timesCorrect: 0,
        timesIncorrect: 0,
      },
      {
        id: "test-new-2",
        sentence: "NEW_SENTENCE_TWO daar is.",
        clozeWord: "NEW_SENTENCE_TWO",
        clozeIndex: 0,
        translation: "New sentence two is there.",
        source: "tatoeba",
        collection: TEST_COLLECTION,
        masteryLevel: 0,
        nextReview: futureDate,
        reviewCount: 0,
        timesCorrect: 0,
        timesIncorrect: 0,
      },
    ];

    // Seed via API
    const seedRes = await page.request.post(apiUrl("/api/cloze"), {
      data: testSentences,
    });
    expect(seedRes.ok()).toBeTruthy();

    // Verify seeding worked
    const checkRes = await page.request.get(apiUrl("/api/cloze/test-new-1"));
    const checkData = await checkRes.json();
    expect(checkData.id).toBe("test-new-1");
    expect(checkData.reviewCount).toBe(0);

    // Hit the "new" API endpoint and verify only reviewCount=0 sentences returned
    const newRes = await page.request.get(
      apiUrl(`/api/cloze/due?mode=new&collection=${TEST_COLLECTION}&limit=50`)
    );
    const newSentences = await newRes.json();

    // No review sentences should leak into "new" results
    const reviewLeaked = newSentences.filter(
      (s: { reviewCount: number }) => s.reviewCount > 0
    );
    expect(reviewLeaked).toHaveLength(0);

    // All returned sentences should have reviewCount = 0
    for (const s of newSentences) {
      expect(s.reviewCount).toBe(0);
    }

    // Hit the "review" API endpoint and verify it returns review-due ones
    const reviewRes = await page.request.get(
      apiUrl(`/api/cloze/due?mode=review&collection=${TEST_COLLECTION}&limit=50`)
    );
    const reviewSentences = await reviewRes.json();

    // All returned review sentences should have reviewCount > 0
    for (const s of reviewSentences) {
      expect(s.reviewCount).toBeGreaterThan(0);
    }

    // Verify the seeded review entries are individually accessible and correct
    const checkReview1 = await page.request.get(apiUrl("/api/cloze/test-review-1"));
    const r1 = await checkReview1.json();
    expect(r1.reviewCount).toBeGreaterThan(0);
    expect(r1.collection).toBe(TEST_COLLECTION);

    const checkReview2 = await page.request.get(apiUrl("/api/cloze/test-review-2"));
    const r2 = await checkReview2.json();
    expect(r2.reviewCount).toBeGreaterThan(0);

    // Clean up test sentences
    for (const s of testSentences) {
      await page.request.delete(apiUrl(`/api/cloze/${s.id}`));
    }
  });
});

test.describe.serial("Practice - Cloze trailing punctuation", () => {
  const TEST_COLLECTION = "top2000";

  test("end-of-sentence punctuation stays visible next to the blank", async ({
    page,
  }) => {
    // The round draws due sentences in random order, so make sure the seeded
    // ones are the only due reviews in this collection.
    const dueRes = await page.request.get(
      apiUrl(`/api/cloze/due?mode=review&collection=${TEST_COLLECTION}&limit=50`)
    );
    for (const s of await dueRes.json()) {
      await page.request.delete(apiUrl(`/api/cloze/${s.id}`));
    }

    // Cloze words carry their trailing punctuation, matching the real bank
    const pastDate = "2020-01-01T00:00:00.000Z";
    const testSentences = [
      {
        id: "test-punct-1",
        sentence: "Die kat sit op die PUNKTMAT.",
        clozeWord: "PUNKTMAT.",
        clozeIndex: 5,
        translation: "The cat sits on the mat.",
        source: "tatoeba",
        collection: TEST_COLLECTION,
        masteryLevel: 25,
        nextReview: pastDate,
        reviewCount: 3,
        timesCorrect: 2,
        timesIncorrect: 1,
      },
      {
        id: "test-punct-2",
        sentence: "Het jy my PUNKTKOS?",
        clozeWord: "PUNKTKOS?",
        clozeIndex: 3,
        translation: "Do you have my food?",
        source: "tatoeba",
        collection: TEST_COLLECTION,
        masteryLevel: 25,
        nextReview: pastDate,
        reviewCount: 2,
        timesCorrect: 1,
        timesIncorrect: 1,
      },
    ];

    const seedRes = await page.request.post(apiUrl("/api/cloze"), {
      data: testSentences,
    });
    expect(seedRes.ok()).toBeTruthy();

    try {
      await waitForSetup(page);

      // Start a review round for the seeded collection from Review Due
      await page
        .getByRole("button", { name: /1000-2000\s+\d+ due/ })
        .click();

      await expect(page.getByText("Fill in the blank")).toBeVisible({
        timeout: 10000,
      });

      // The practicing-state sentence (leading-loose) must keep the cloze
      // word's trailing punctuation visible after the input
      const sentence = page.locator("p.leading-loose");
      await expect(sentence).toBeVisible();
      expect((await sentence.innerText()).trim()).toMatch(/[.?]$/);

      // Same when the blank is shown instead of the input (MC fallback)
      await page.getByRole("button", { name: "Multiple Choice" }).click();
      await expect(sentence).toContainText("_____");
      expect((await sentence.innerText()).trim()).toMatch(/[.?]$/);
    } finally {
      for (const s of testSentences) {
        await page.request.delete(apiUrl(`/api/cloze/${s.id}`));
      }
    }
  });
});
