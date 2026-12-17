# PCatLauncher

PCatLauncher is an independent Windows launcher for Minecraft: Java Edition. It helps manage game instances and modpacks.

## Microsoft sign-in and game access

Sign-in opens Microsoft's official page in the system browser. PCatLauncher does not ask users to enter their Microsoft password in the launcher.

After sign-in, the launcher uses Xbox Live and XSTS authentication, then checks the Minecraft profile and game entitlements through Minecraft Services. Full-game launch requires a verified profile and Minecraft ownership.

Players without ownership may use the official Minecraft Demo after signing in with Microsoft, if a valid Java profile is available. Demo mode is single-player and cannot join servers. It does not provide full-game access.

The launcher does not provide offline or local-username login, custom authentication servers, or third-party cape services.

## Privacy and external services

Microsoft access and refresh tokens are stored locally and protected with Windows DPAPI. Passwords are entered only on Microsoft's official sign-in page.

Mod catalog features connect to Modrinth and CurseForge. The Friends feature uses ntfy.sh as a relay. Friend presence includes the chosen display name and status, and chat messages pass through the relay. Do not send sensitive information through Friends.

## Cosmetics

The launcher retrieves skins and capes from the signed-in Minecraft profile. Skin changes are sent to Minecraft Services for that profile.

## Project status

Minecraft Services access for the configured application ID is subject to Microsoft's and Minecraft's review process. This repository does not claim that the application is approved.

## Disclaimer

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.

Minecraft is a trademark of Microsoft. This project is independently developed and is not affiliated with Microsoft or Mojang.

## Support

For questions or bug reports, open an issue in this GitHub repository.
