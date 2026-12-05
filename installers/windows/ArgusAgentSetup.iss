; Inno Setup Script for Argus Sentinel Host Agent (ArgusAgentSetup.exe)
#define MyAppName "Argus Sentinel Host Agent"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "Argus Sentinel"
#define MyAppExeName "argus-agent.exe"

[Setup]
AppId={{8D4F6A2E-1B9A-4E7C-9D55-3F1C2A4B5E6F}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\ArgusSentinel
DefaultGroupName={#MyAppName}
OutputDir=dist
OutputBaseFilename=ArgusAgentSetup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
WizardStyle=modern

[Files]
Source: "dist\argus-agent.exe"; DestDir: "{app}"; Flags: ignoreversion

[Code]
var
  ProfilePage: TInputOptionWizardPage;
  EnrollmentPage: TInputQueryWizardPage;

procedure InitializeWizard;
begin
  ProfilePage := CreateInputOptionWizardPage(wpSelectDir,
    'Monitoring Profile', 'Select the telemetry collection profile for this host.',
    'Choose a profile:', True, False);
  ProfilePage.Add('Standard (CPU, Memory, Disk, Network, Services - 15s)');
  ProfilePage.Add('Minimal Spark (60s intervals for low-quota environments)');
  ProfilePage.SelectedValueIndex := 0;

  EnrollmentPage := CreateInputQueryWizardPage(ProfilePage.ID,
    'Agent Enrollment', 'Enter your single-use Argus Sentinel enrollment code.',
    'Generate an enrollment code from Organization -> Agents -> Add Agent.');
  EnrollmentPage.Add('Enrollment Code:', False);
  EnrollmentPage.Add('Organization ID:', False);
end;

[Run]
Filename: "{app}\{#MyAppExeName}"; Parameters: "--enroll {code:GetEnrollmentCode}"; StatusMsg: "Registering host and verifying initial heartbeat..."; Flags: runhidden waituntilterminated
