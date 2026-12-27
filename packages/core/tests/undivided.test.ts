import { expect, test } from "bun:test";

import { check, explain } from "../src/index.ts";
import { withWorkspace, WORKSPACE } from "./skillset-lint-fixture.ts";

const SWITCH = "pilot = 0\n[skillset]\nenabled = true\n";
const config = (extra: string, before = "") => ({
  ...WORKSPACE,
  "ropes.toml": `${before}${SWITCH}${extra}`,
});

/** The configuration error of each verb, which must agree. */
const refusal = async (files: Readonly<Record<string, string>>) => {
  let said = "";
  await withWorkspace(files, undefined, async ({ root }) => {
    const request = { cwd: root, paths: ["notes.txt"] };
    const answers = await Promise.all([check(request), explain(request)]);
    const errors = answers.map((answer) =>
      answer.ok ? "accepted" : JSON.stringify(answer.error)
    );
    expect(errors[0]).toBe(errors[1] ?? "");
    said = errors[0] ?? "";
  });
  return said;
};

test("enabling the tool and delegating a file it reads is an error", async () => {
  const said = await refusal(
    config('[delegates.script]\npaths = [".skillset/skills/beta/**"]\n')
  );
  expect(said).toContain("skillset.enabled is true");
  expect(said).toContain("delegates.script");
  expect(said).toContain(".skillset/skills/beta/SKILL.md");
  expect(said).toContain("domains");
});

test("its own domain, or the manifest alone, cannot be delegated either", async () => {
  expect(
    await refusal(
      config('[delegates.script]\npaths = ["**"]\ndomains = ["skillset"]\n')
    )
  ).toContain("delegates.script");
  expect(
    await refusal(config('[delegates.script]\npaths = ["skillset.yaml"]\n'))
  ).toContain("skillset.yaml");
});

test("other domains and other files can be delegated", async () => {
  expect(
    await refusal(
      config(
        '[delegates.script]\npaths = [".skillset/**"]\ndomains = ["lint"]\n'
      )
    )
  ).toBe("accepted");
  expect(
    await refusal(config('[delegates.script]\npaths = ["vendor/**"]\n'))
  ).toBe("accepted");
});

test("the manifest cannot be excluded while the tool is enabled", async () => {
  const said = await refusal(config("", 'exclude = ["skillset.yaml"]\n'));
  expect(said).toContain("exclude");
  expect(said).toContain("skillset.yaml");
  expect(await refusal(config("", 'exclude = ["vendor/**"]\n'))).toBe(
    "accepted"
  );
});

test("delegating the files is fine while the tool is off", async () => {
  expect(
    await refusal({
      ...WORKSPACE,
      "ropes.toml":
        'pilot = 0\n[delegates.script]\npaths = [".skillset/**", "skillset.yaml"]\n',
    })
  ).toBe("accepted");
});
