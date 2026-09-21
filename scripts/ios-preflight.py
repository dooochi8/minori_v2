#!/usr/bin/env python3
"""Report iOS build, simulator, device, and signing readiness without identifiers."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any


REPO_ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = REPO_ROOT / "apps/ios/ios/App/App.xcworkspace"
SCHEME = "App"


class PreflightError(RuntimeError):
    pass


def run(*args: str, env: dict[str, str] | None = None) -> str:
    result = subprocess.run(
        args,
        cwd=REPO_ROOT,
        env=env,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    if result.returncode != 0:
        command = " ".join(args[:2])
        raise PreflightError(f"{command} failed with exit code {result.returncode}")
    return result.stdout


def command_version(command: str, *args: str, env: dict[str, str]) -> str:
    if shutil.which(command, path=env.get("PATH")) is None:
        raise PreflightError(f"required command not found: {command}")
    output = run(command, *args, env=env)
    return output.strip().splitlines()[0]


def runtime_inventory(env: dict[str, str]) -> list[dict[str, str]]:
    data = json.loads(run("xcrun", "simctl", "list", "runtimes", "--json", env=env))
    return sorted(
        [
            {"name": item["name"], "version": item["version"]}
            for item in data.get("runtimes", [])
            if item.get("isAvailable") and item.get("platform") == "iOS"
        ],
        key=lambda item: item["version"],
    )


def simulator_inventory(env: dict[str, str]) -> dict[str, int]:
    data = json.loads(run("xcrun", "simctl", "list", "devices", "available", "--json", env=env))
    counts = {"iphone": 0, "ipad": 0}
    for devices in data.get("devices", {}).values():
        for device in devices:
            device_type = str(device.get("deviceTypeIdentifier", ""))
            if ".iPhone-" in device_type:
                counts["iphone"] += 1
            elif ".iPad-" in device_type:
                counts["ipad"] += 1
    return counts


def physical_device_inventory(env: dict[str, str]) -> dict[str, Any]:
    with tempfile.NamedTemporaryFile(suffix=".json") as output_file:
        run(
            "xcrun",
            "devicectl",
            "list",
            "devices",
            "--json-output",
            output_file.name,
            env=env,
        )
        output_file.seek(0)
        data = json.load(output_file)

    devices: list[dict[str, Any]] = []
    for item in data.get("result", {}).get("devices", []):
        hardware = item.get("hardwareProperties", {})
        if hardware.get("platform") not in {"iOS", "iPadOS"}:
            continue
        connection = item.get("connectionProperties", {})
        properties = item.get("deviceProperties", {})
        devices.append(
            {
                "platform": hardware.get("platform", "unknown"),
                "os_version": properties.get("osVersionNumber", "unknown"),
                "pairing_state": connection.get("pairingState", "unknown"),
                "tunnel_state": connection.get("tunnelState", "unknown"),
                "developer_mode": properties.get("developerModeStatus", "unknown"),
                "developer_services_available": bool(properties.get("ddiServicesAvailable", False)),
            }
        )

    return {
        "count": len(devices),
        "ready_count": sum(
            device["pairing_state"] == "paired"
            and device["tunnel_state"] == "connected"
            and device["developer_mode"] == "enabled"
            and device["developer_services_available"]
            for device in devices
        ),
        "devices": devices,
    }


def signing_inventory(env: dict[str, str]) -> dict[str, Any]:
    settings = run(
        "xcodebuild",
        "-workspace",
        str(WORKSPACE),
        "-scheme",
        SCHEME,
        "-sdk",
        "iphoneos",
        "-showBuildSettings",
        "CODE_SIGNING_ALLOWED=NO",
        env=env,
    )
    values: dict[str, str] = {}
    wanted = {
        "CODE_SIGN_STYLE",
        "DEVELOPMENT_TEAM",
        "IPHONEOS_DEPLOYMENT_TARGET",
        "PRODUCT_BUNDLE_IDENTIFIER",
        "TARGETED_DEVICE_FAMILY",
    }
    for line in settings.splitlines():
        match = re.match(r"\s*([A-Z_]+) = (.*)$", line)
        if match and match.group(1) in wanted:
            values[match.group(1)] = match.group(2)

    identities = run("security", "find-identity", "-v", "-p", "codesigning", env=env)
    identity_match = re.search(r"(\d+) valid identities found", identities)
    return {
        "automatic_signing": values.get("CODE_SIGN_STYLE") == "Automatic",
        "development_team_configured": bool(values.get("DEVELOPMENT_TEAM")),
        "valid_codesigning_identity_count": int(identity_match.group(1)) if identity_match else 0,
        "deployment_target": values.get("IPHONEOS_DEPLOYMENT_TARGET", "unknown"),
        "bundle_identifier": values.get("PRODUCT_BUNDLE_IDENTIFIER", "unknown"),
        "targeted_device_family": values.get("TARGETED_DEVICE_FAMILY", "unknown"),
    }


def main() -> int:
    developer_dir = os.environ.get("DEVELOPER_DIR")
    if not developer_dir:
        print("DEVELOPER_DIR must point to the selected Xcode installation.", file=sys.stderr)
        return 2
    if not Path(developer_dir).is_dir():
        print("DEVELOPER_DIR does not exist.", file=sys.stderr)
        return 2

    env = os.environ.copy()
    env["DEVELOPER_DIR"] = developer_dir
    try:
        xcode_output = run("xcodebuild", "-version", env=env).strip().splitlines()
        report: dict[str, Any] = {
            "xcode": {"version": xcode_output[0], "build": xcode_output[1]},
            "cocoapods": command_version("pod", "--version", env=env),
            "ios_runtimes": runtime_inventory(env),
            "available_simulators": simulator_inventory(env),
            "signing": signing_inventory(env),
            "physical_devices": physical_device_inventory(env),
        }
    except (PreflightError, json.JSONDecodeError, KeyError, IndexError) as error:
        print(f"preflight failed: {error}", file=sys.stderr)
        return 1

    blockers: list[str] = []
    if not report["signing"]["development_team_configured"]:
        blockers.append("development_team_not_configured")
    if report["signing"]["valid_codesigning_identity_count"] == 0:
        blockers.append("codesigning_identity_unavailable")
    if report["physical_devices"]["ready_count"] == 0:
        blockers.append("physical_device_not_ready")
    report["device_run_ready"] = not blockers
    report["blockers"] = blockers
    print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
