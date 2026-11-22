import {
  createWorkspaceProject,
  saveFixtureScreenshot,
  waitForDesktopReady,
} from "./support";

describe("GitHub Issues and pull requests", () => {
  it("captures issue browsing, search, and pull request list states", async () => {
    const workspace = process.env.RUXEX_E2E_GITHUB_WORKSPACE;
    if (!workspace) {
      throw new Error("RUXEX_E2E_GITHUB_WORKSPACE is required");
    }

    await waitForDesktopReady();
    const projectId = await createWorkspaceProject("GitHub fixture", workspace);
    await browser.url(`tauri://localhost/#/projects/${projectId}/github`);
    await $("h1=Issues & pull requests").waitForDisplayed({ timeout: 15_000 });
    await $("button=Issues").waitForDisplayed({ timeout: 30_000 });
    const issueSection = $("section[aria-label='Issues']");
    await issueSection.$("button*=Improve keyboard navigation").waitForDisplayed({ timeout: 15_000 });
    await issueSection.$("button*=Polish empty states").waitForDisplayed({ timeout: 15_000 });
    await saveFixtureScreenshot("github-issues-ordinary.png");

    await issueSection.$("button*=Improve keyboard navigation").click();
    await $("h2=Improve keyboard navigation").waitForDisplayed({ timeout: 15_000 });
    await $("p=fixture-maintainer").waitForDisplayed({ timeout: 10_000 });
    await saveFixtureScreenshot("github-issue-detail-ordinary.png");

    const search = $("input[aria-label='Search Issues']");
    await search.setValue("Polish empty states");
    await browser.waitUntil(
      async () =>
        (await issueSection.$("button*=Polish empty states").isDisplayed()) &&
        !(await issueSection.$("button*=Improve keyboard navigation").isExisting()),
      {
        timeout: 15_000,
        timeoutMsg: "GitHub Issue search should show the matching fixture Issue",
      },
    );
    await saveFixtureScreenshot("github-issues-search-ordinary.png");

    await $("button=Pull requests").click();
    await browser.waitUntil(
      async () => (await $$('section[aria-label="Pull requests"] tbody tr').length) === 2,
      {
        timeout: 15_000,
        timeoutMsg: "The fixture Pull Request list should show both sample requests",
      },
    );
    await saveFixtureScreenshot("github-pull-requests-ordinary.png");
  });
});
