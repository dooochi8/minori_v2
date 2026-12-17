import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const PROJECT_PATH = "apps/ios/ios/App/App.xcodeproj/project.pbxproj";
const APP_TARGET_MARKER = "INFOPLIST_FILE = App/Info.plist;";

// 実機確認のために Xcode で Team を選ぶと作業ツリーの project.pbxproj は必ず変わる。
// 作業ツリーではなくコミット済みの内容を調べ、個人の設定や推奨設定の差分がコミットされたときだけ落とす。
function readCommittedProject() {
  return execFileSync("git", ["show", `HEAD:${PROJECT_PATH}`], { cwd: repositoryRoot, encoding: "utf8" });
}

function buildSettingsBlocks(project) {
  return [...project.matchAll(/buildSettings = \{([\s\S]*?)\n\t\t\t\};/gu)].map((match) => match[1]);
}

function findProjectSettingViolations(project) {
  const violations = [];
  const blocks = buildSettingsBlocks(project);
  const appTargetBlocks = blocks.filter((block) => block.includes(APP_TARGET_MARKER));

  if (/\bDEVELOPMENT_TEAM = /u.test(project)) violations.push("DEVELOPMENT_TEAM is committed");
  if (/\bENABLE_USER_SCRIPT_SANDBOXING = YES;/u.test(project)) violations.push("user script sandboxing is enabled");
  for (const match of project.matchAll(/\bIPHONEOS_DEPLOYMENT_TARGET = ([^;]+);/gu)) {
    if (match[1] !== "15.0") violations.push(`deployment target is ${match[1]}`);
  }
  if (appTargetBlocks.length !== 3) violations.push(`expected 3 App target configurations, found ${appTargetBlocks.length}`);
  for (const block of appTargetBlocks) {
    if (!block.includes("ENABLE_USER_SCRIPT_SANDBOXING = NO;")) {
      violations.push("App target does not pin user script sandboxing to NO");
    }
  }
  return violations;
}

test("committed iOS project keeps CocoaPods scripts outside the sandbox and holds no personal Team", () => {
  assert.deepEqual(findProjectSettingViolations(readCommittedProject()), []);
});

test("project check rejects a personal Team, Xcode's recommended sandboxing and a changed deployment target", () => {
  const project = readCommittedProject();

  const withTeam = project.replace(APP_TARGET_MARKER, `DEVELOPMENT_TEAM = ABCDE12345;\n\t\t\t\t${APP_TARGET_MARKER}`);
  assert.deepEqual(findProjectSettingViolations(withTeam), ["DEVELOPMENT_TEAM is committed"]);

  const withRecommendedSettings = project
    .replaceAll("ENABLE_USER_SCRIPT_SANDBOXING = NO;", "ENABLE_USER_SCRIPT_SANDBOXING = YES;")
    .replaceAll("IPHONEOS_DEPLOYMENT_TARGET = 15.0;", 'IPHONEOS_DEPLOYMENT_TARGET = "$(RECOMMENDED_IPHONEOS_DEPLOYMENT_TARGET)";');
  const violations = findProjectSettingViolations(withRecommendedSettings);
  assert.ok(violations.includes("user script sandboxing is enabled"));
  assert.ok(violations.includes("App target does not pin user script sandboxing to NO"));
  assert.ok(violations.includes('deployment target is "$(RECOMMENDED_IPHONEOS_DEPLOYMENT_TARGET)"'));
});

test("project check rejects an App target that drops the sandboxing pin", () => {
  const project = readCommittedProject().replace("\t\t\t\tENABLE_USER_SCRIPT_SANDBOXING = NO;\n", "");

  assert.deepEqual(findProjectSettingViolations(project), ["App target does not pin user script sandboxing to NO"]);
});

function configurationSettings(project, name) {
  return [...project.matchAll(/\n\t\t[0-9A-F]{24} \/\* ([^*]+) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;\n(?:\t\t\tbaseConfigurationReference = [^\n]+\n)?\t\t\tbuildSettings = \{([\s\S]*?)\n\t\t\t\};\n\t\t\tname = ([^;]+);/gu)]
    .filter((match) => match[3] === name)
    .map((match) => match[2]);
}

test("the TestFlight internal configuration builds exactly like Release", () => {
  const project = readCommittedProject();
  const release = configurationSettings(project, "Release");
  const internal = configurationSettings(project, "TestFlightInternal");

  assert.equal(release.length, 2);
  assert.deepEqual(internal, release);
  assert.match(project, /baseConfigurationReference = [0-9A-F]{24} \/\* Pods-App\.testflightinternal\.xcconfig \*\/;/u);
});

function findPrivacyManifestViolations(project) {
  const fileRef = project.match(/\n\t\t([0-9A-F]{24}) \/\* PrivacyInfo\.xcprivacy \*\/ = \{isa = PBXFileReference;[^\n]*path = PrivacyInfo\.xcprivacy;/u)?.[1];
  if (fileRef === undefined) return ["PrivacyInfo.xcprivacy has no file reference"];
  const violations = [];
  const appGroup = project.match(/\/\* App \*\/ = \{\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = \(([\s\S]*?)\);/u)?.[1] ?? "";
  if (!appGroup.includes(fileRef)) violations.push("PrivacyInfo.xcprivacy is not in the App group");
  const buildFile = project.match(new RegExp(`\\n\\t\\t([0-9A-F]{24}) [^\\n]*= \\{isa = PBXBuildFile; fileRef = ${fileRef} `, "u"))?.[1];
  const resources = project.match(/isa = PBXResourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/u)?.[1] ?? "";
  if (buildFile === undefined || !resources.includes(buildFile)) violations.push("PrivacyInfo.xcprivacy is not in the Resources build phase");
  return violations;
}

test("committed iOS project bundles the app's privacy manifest as a resource", () => {
  assert.deepEqual(findPrivacyManifestViolations(readCommittedProject()), []);
});

test("privacy manifest check rejects a project whose build file entry was dropped", () => {
  const project = readCommittedProject().replace(/\n\t\t[0-9A-F]{24} \/\* PrivacyInfo\.xcprivacy in Resources \*\/ = \{isa = PBXBuildFile;[^\n]*/u, "");
  assert.deepEqual(findPrivacyManifestViolations(project), ["PrivacyInfo.xcprivacy is not in the Resources build phase"]);
});
