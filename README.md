# Astra Launcher

Astra Launcher is an independent Windows launcher for Minecraft: Java Edition. It helps manage game instances and modded profiles.

## Features

- Create and manage separate Minecraft instances.
- Show the full available version catalog, including snapshots, alpha, beta and experimental versions, or switch to releases only in Settings.
- Detect missing or truncated runtime files before launch and use the Java requirement declared by version metadata.
- Browse Modrinth and CurseForge catalogs and import `.mrpack` packs.
- Choose memory and Java settings per instance.
- View worlds and media, and manage skins from an official Minecraft profile.
- A small hidden title-bar easter egg restores the Library Cat page and cat panorama artwork.

## Microsoft sign-in and game access

Sign-in opens the official Microsoft page in the system browser. The launcher never asks for a Microsoft password in its own UI. It uses the Microsoft, Xbox Live, and XSTS authentication flow, then checks the Minecraft profile and entitlements through Minecraft Services before enabling full-game launch.

Players without a full-game entitlement can use the official Minecraft Demo after Microsoft sign-in when an eligible Java profile is available. Demo mode is limited by Minecraft and does not provide full-game or server access.

There is no offline or local-username login, custom authentication server, or third-party cape service. Only capes returned by the signed-in player's official Minecraft profile are shown.

## Privacy and external services

Microsoft access and refresh tokens are stored locally and protected with Windows DPAPI. Passwords and verification codes are handled on Microsoft's official sign-in page. The launcher communicates with Microsoft, Xbox, and Minecraft Services for sign-in and profile checks. Mod catalogs use Modrinth and CurseForge services.

Do not put account tokens, `data/`, worlds, instance folders, Python runtimes, or generated installers into the source repository. The repository `.gitignore` excludes common local data and build outputs.

## Build the installer

On Windows, run PowerShell from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File installer\BuildInstaller.ps1
```

The script builds the setup executable under `dist/`. It uses the .NET Framework C# compiler and embeds the launcher source and UI assets. The legacy setup filename is retained for compatibility with existing updater clients.

## Branding

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft. Minecraft is a trademark of Microsoft.

## Support

For questions or bug reports, open an issue in this repository.

## Website

The `website/` folder contains the static Astra Launcher site. To publish it on Render, connect this repository as a Static Site and use `website` as the publish directory. See [`website/README.md`](website/README.md) for the build settings, or deploy the included `render.yaml` as a Blueprint.

## License

No project-wide license is currently included. Public visibility alone does not grant permission to reuse or redistribute the source. The bundled Onest font includes its own license file.
