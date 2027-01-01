import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function readWorkflow(name: string): string {
  return readFileSync(
    path.join(process.cwd(), ".github/workflows", name),
    "utf-8",
  );
}

describe("workflow SHA guards", () => {
  const deploy = readWorkflow("deploy.yml");
  const syncLive = readWorkflow("sync-live.yml");
  const syncTest = readWorkflow("sync-test.yml");
  const syncReusable = readWorkflow("_sync-patch.yml");

  it("deploy checks out the caller-provided ref and asserts HEAD matches it", () => {
    expect(deploy).toContain("ref: ${{ inputs.ref || github.sha }}");
    expect(deploy).toContain("git rev-parse HEAD");
    expect(deploy).toContain("체크아웃 커밋");
    expect(deploy).toContain("checked_out_sha: ${{ steps.resolve-ref.outputs.checked_out_sha }}");
  });

  it("deploy stamps the build id from the asserted checkout, not the trigger SHA", () => {
    expect(deploy).toContain(
      "BUILD_COMMIT_SHA: ${{ steps.resolve-ref.outputs.checked_out_sha }}",
    );
    expect(deploy).not.toContain(
      "BUILD_COMMIT_SHA: ${{ inputs.ref || github.sha }}",
    );
  });

  it("deploy skips bot push events so the reusable-call path stays the single deploy route", () => {
    expect(deploy).toContain("github-actions[bot]");
  });

  it("deploy skips a stale ref that is behind origin/main instead of overwriting newer builds", () => {
    expect(deploy).toContain("id: check-stale-ref");
    expect(deploy).toContain("git merge-base --is-ancestor");
    expect(deploy).toContain("steps.check-stale-ref.outputs.outdated != 'true'");
    // 순서 역전을 막는 장치 자체는 cancel-in-progress: false를 유지합니다.
    expect(deploy).toContain("group: deploy-production");
    expect(deploy).toContain("cancel-in-progress: false");
    const installMatch = deploy.match(/- name: Install dependencies\r?\n([\s\S]*?)run: npm ci/);
    expect(installMatch?.[1]).toContain(
      "if: ${{ steps.check-stale-ref.outputs.outdated != 'true' }}",
    );
  });

  it("live and test workflows are independent callers of the shared reusable sync workflow", () => {
    expect(syncLive).toContain("group: sync-live");
    expect(syncTest).toContain("group: sync-test");
    expect(syncLive).toContain("uses: ./.github/workflows/_sync-patch.yml");
    expect(syncTest).toContain("uses: ./.github/workflows/_sync-patch.yml");
    expect(syncLive).toContain("server: live");
    expect(syncTest).toContain("server: test");
    expect(syncLive).not.toContain("server: test");
    expect(syncTest).not.toContain("server: live");
  });

  it("passes only required secrets to reusable workflows", () => {
    for (const wf of [syncLive, syncTest]) {
      expect(wf).not.toContain("secrets: inherit");
      expect(wf).toContain("SYNC_APP_ID: ${{ secrets.SYNC_APP_ID }}");
      expect(wf).toContain("NEXON_OPEN_API_KEY: ${{ secrets.NEXON_OPEN_API_KEY }}");
      // GITHUB_TOKEN은 workflow_call.secrets에 선언할 수 없는 시스템 예약 이름이라
      // 호출 워크플로가 이름으로 명시 전달하면 Invalid secret 오류가 발생함.
      // 재사용 워크플로는 github.token / secrets.GITHUB_TOKEN에 자동 접근 권한이 있으므로 전달하지 않음.
      expect(wf).not.toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
    }
    const autoMerge = readWorkflow("auto-merge.yml");
    expect(autoMerge).not.toContain("secrets: inherit");
    expect(autoMerge).toContain(
      "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
    );
    expect(autoMerge).toContain(
      "CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}",
    );
  });

  it("reusable sync opens a PR on a temp branch with the org GitHub App token before auto-merge triggers deploy", () => {
    const autoMerge = readWorkflow("auto-merge.yml");
    expect(syncReusable).toContain("sha: ${{ steps.commit.outputs.sha }}");
    expect(syncReusable).toContain("gh pr create --base main --head \"$BRANCH\"");
    expect(syncReusable).not.toContain("gh workflow run pr.yml");
    expect(syncReusable).not.toContain("gh workflow run security-audit.yml");
    expect(syncReusable).toContain("gh pr merge \"$PR_NUMBER\" --auto --squash --delete-branch");
    expect(autoMerge).toContain("uses: ./.github/workflows/deploy.yml");
    expect(autoMerge).toContain("ref: ${{ needs.merge.outputs.merge_sha }}");
    expect(deploy).toContain("verify:live");
    expect(deploy).toContain("--server");
    expect(deploy).toContain("--patch-id");
    expect(deploy).not.toContain("if: ${{ inputs.server != '' }}");
    expect(deploy).toContain('if [ -n "$DEPLOY_SERVER" ]');
    expect(deploy).toContain('if [ -n "$DEPLOY_PATCH_IDS" ]');
    expect(deploy).toContain("'data/patch-aux/*.json'");
    expect(deploy).toContain("verify_all=$VERIFY_ALL");
    expect(deploy).toContain("ARGS+=(--all)");
    expect(deploy).not.toContain("paste -sd ',' - || true");
  });

  it("all sync workflows use yunyun-sync-bot GitHub App token while keeping GITHUB_TOKEN for check-runs and issues", () => {
    const appActionPin =
      "actions/create-github-app-token@acaece7d8da19e4b5d04e168913c70a76932682e";
    for (const name of [
      "sync-events.yml",
      "_sync-patch.yml",
      "sync-job-stats.yml",
      "rescore-latest.yml",
    ]) {
      const wf = readWorkflow(name);
      expect(wf, name).toContain(appActionPin);
      expect(wf, name).toContain("app-id: ${{ secrets.SYNC_APP_ID }}");
      expect(wf, name).toContain("private-key: ${{ secrets.SYNC_APP_PRIVATE_KEY }}");
      expect(wf, name).toContain("token: ${{ steps.app-token.outputs.token }}");
      expect(wf, name).toContain("GH_TOKEN: ${{ steps.app-token.outputs.token }}");
      expect(wf, name).toContain("yunyun-sync-bot[bot]");
      expect(wf, name).toContain("375809332+yunyun-sync-bot[bot]@users.noreply.github.com");
      expect(wf, name).toContain('GH_TOKEN="$GITHUB_TOKEN" gh api');
      expect(wf, name).not.toContain("gh workflow run pr.yml");
      expect(wf, name).not.toContain("gh workflow run security-audit.yml");
    }

    const alertSection = syncReusable.slice(
      syncReusable.indexOf("name: Manage ingest alert issue"),
    );
    expect(alertSection).toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
  });

  it("sync-live and sync-test declare permissions matching _sync-patch.yml to avoid startup_failure", () => {
    for (const wf of [syncLive, syncTest, syncReusable]) {
      expect(wf).toContain("contents: read");
      expect(wf).toContain("issues: write");
      expect(wf).toContain("checks: read");
    }
  });

  it("reusable sync rebuilds the index and opens a PR instead of pushing directly to main", () => {
    expect(syncReusable).toContain("npm run rebuild-index");
    expect(syncReusable).not.toContain("git push origin HEAD:main");
    expect(syncReusable).toContain("git push origin \"$BRANCH\"");
  });

  it("all workflows pin Node 24 compatible checkout/setup-node actions (@v7) with no deprecated @v4", () => {
    const rescore = readWorkflow("rescore-latest.yml");
    const securityAudit = readWorkflow("security-audit.yml");
    for (const wf of [deploy, syncReusable, rescore, securityAudit]) {
      expect(wf).not.toContain("actions/checkout@v4");
      expect(wf).not.toContain("actions/setup-node@v4");
      expect(wf).toContain("actions/checkout@v7");
      expect(wf).toContain("actions/setup-node@v7");
    }
  });

  it("decouples npm audit from deploy.yml into a dedicated security-audit.yml workflow", () => {
    const securityAudit = readWorkflow("security-audit.yml");
    expect(deploy).not.toContain("npm audit");

    expect(securityAudit).toContain("contents: read");
    expect(securityAudit).toContain("pull_request:");
    expect(securityAudit).toContain("package.json");
    expect(securityAudit).toContain("package-lock.json");
    expect(securityAudit).toContain("workflow_dispatch:");
    expect(securityAudit).toContain("node-version: 24");
    expect(securityAudit).not.toContain("cache: npm");
    expect(securityAudit).not.toContain("run: npm ci");
    expect(securityAudit).toContain("run: npm audit --omit=dev --audit-level=high");
    expect(securityAudit).toContain("run: npm audit --audit-level=high");
    const prodAuditMatch = securityAudit.match(
      /- name: Audit production dependencies[^\n]*\r?\n([\s\S]*?)run: npm audit --omit=dev --audit-level=high/,
    );
    expect(prodAuditMatch).not.toBeNull();
    expect(prodAuditMatch![1]).not.toContain("continue-on-error: true");
    const allAuditMatch = securityAudit.match(
      /- name: Audit all dependencies[^\n]*\r?\n([\s\S]*?)run: npm audit --audit-level=high/,
    );
    expect(allAuditMatch).not.toBeNull();
    expect(allAuditMatch![1]).toContain("continue-on-error: true");

    const cronMatch = securityAudit.match(/cron:\s*["']([^"']+)["']/);
    expect(cronMatch).not.toBeNull();
    const minuteField = cronMatch![1].trim().split(/\s+/)[0];
    expect(minuteField).not.toBe("0");
  });

  it("uses a single Cloudflare Cron hybrid scheduler while sync workflows run on workflow_dispatch only", () => {
    expect(
      existsSync(path.join(process.cwd(), ".github/workflows/dispatch-push.yml")),
    ).toBe(false);

    for (const name of [
      "sync-live.yml",
      "sync-test.yml",
      "sync-events.yml",
      "sync-job-stats.yml",
    ]) {
      const wf = readWorkflow(name);
      expect(wf).toContain("workflow_dispatch:");
      expect(wf).not.toMatch(/^\s*schedule:/m);
    }

    const wranglerConfig = readFileSync(
      path.join(process.cwd(), "wrangler.jsonc"),
      "utf-8",
    );
    expect(wranglerConfig).toContain('"* * * * *"');

    expect(deploy).not.toContain("wrangler secret bulk");
    expect(deploy).not.toContain("VAPID_PRIVATE_KEY");
    expect(deploy).not.toContain("INTERNAL_NOTIFY_SECRET");
    expect(deploy).not.toContain("GITHUB_DISPATCH_TOKEN");
  });

  it("reusable sync persists Cloudflare 403 consecutive block streak via Node 24 cache actions", () => {
    expect(syncReusable).toContain("actions/cache/restore@v6");
    expect(syncReusable).toContain("actions/cache/save@v6");
    expect(syncReusable).toContain("INGEST_CF_STATE_FILE:");
    expect(syncReusable).toContain('INGEST_CF_MAX_CONSECUTIVE_BLOCKS: "3"');
    expect(syncReusable).toContain("steps.ingest.outputs.cf_state_dirty == 'true'");
  });

  it("sync workflows grant issues: write and configure proxy fallback, wall-clock deferral caps, and non-blocking issue alerts", () => {
    for (const wf of [syncReusable, syncLive, syncTest]) {
      expect(wf).toContain("issues: write");
    }
    expect(syncReusable).toContain(
      "INGEST_CRAWL_PROXY_URL: ${{ secrets.INGEST_CRAWL_PROXY_URL }}",
    );
    expect(syncReusable).toContain("INGEST_CF_MAX_DEFERRAL_HOURS:");
    expect(syncReusable).toContain("INGEST_MAINTENANCE_MAX_DEFERRAL_HOURS:");
    expect(syncReusable).toContain("name: Manage ingest alert issue");
    expect(syncReusable).toContain("continue-on-error: true");
    expect(syncReusable).toContain("steps.ingest.outputs.alert_needed == 'true'");
    expect(syncReusable).toContain("steps.ingest.outputs.ingest_status == 'ok'");
    expect(syncReusable).toContain("npm run ingest:alert");
    // Alert step must run after commit step so it never blocks or fails commits
    expect(syncReusable.indexOf("name: Manage ingest alert issue")).toBeGreaterThan(
      syncReusable.indexOf("name: Commit, open PR, and enable auto-merge"),
    );
  });

  it("deploy exposes outdated skip status via workflow_call and deploy job outputs", () => {
    const workflowCallMatch = deploy.match(
      /workflow_call:\r?\n([\s\S]*?)concurrency:/,
    );
    expect(workflowCallMatch?.[1]).toContain("outputs:");
    expect(workflowCallMatch?.[1]).toContain("outdated:");
    expect(workflowCallMatch?.[1]).toContain(
      "value: ${{ jobs.deploy.outputs.outdated }}",
    );

    const jobOutputsMatch = deploy.match(/outputs:\r?\n([\s\S]*?)if:/);
    expect(jobOutputsMatch?.[1]).toContain(
      "outdated: ${{ steps.check-stale-ref.outputs.outdated || 'false' }}",
    );
  });

  it("deploy job extends verify wait budget (>=180s, safely under job timeout) when its ref is outdated", () => {
    expect(deploy).toContain("steps.check-stale-ref.outputs.outdated || 'false'");
    expect(deploy).toContain('if [ "$DEPLOY_OUTDATED" = "true" ]; then');
    expect(deploy).toContain("outdated=true");

    const flagMatch = deploy.match(
      /--max-attempts\s+(\d+)\s+--interval-seconds\s+(\d+)/,
    );
    expect(flagMatch).not.toBeNull();
    const maxAttempts = Number(flagMatch?.[1]);
    const intervalSeconds = Number(flagMatch?.[2]);
    const maxWaitSeconds = (maxAttempts - 1) * intervalSeconds;
    expect(maxWaitSeconds).toBeGreaterThanOrEqual(180);
    // Leave ample margin for 14-20s runner setup and HTTP requests under timeout-minutes: 15 (900s).
    expect(maxWaitSeconds).toBeLessThanOrEqual(240);
    expect(deploy).toContain("timeout-minutes: 15");
  });

  it("rescore workflow opens a PR on a temp branch and delegates deployment to auto-merge.yml", () => {
    const rescore = readWorkflow("rescore-latest.yml");
    const autoMerge = readWorkflow("auto-merge.yml");
    expect(rescore).not.toContain("git push origin HEAD:main");
    expect(rescore).toContain("gh pr create --base main --head \"$BRANCH\"");
    expect(rescore).toContain("gh pr merge \"$PR_NUMBER\" --auto --squash --delete-branch");
    expect(autoMerge).toContain("uses: ./.github/workflows/deploy.yml");
  });
});
