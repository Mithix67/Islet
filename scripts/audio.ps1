param(
  [switch]$Worker
)

$ErrorActionPreference = 'Stop'
try {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [Console]::InputEncoding = $utf8
  [Console]::OutputEncoding = $utf8
} catch {}

$src = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace IslandAudioNative
{
    public class AudioDeviceInfo
    {
        public string id { get; set; }
        public string name { get; set; }
        public int volume { get; set; }
        public bool muted { get; set; }
        public bool isDefault { get; set; }
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROPERTYKEY
    {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROPVARIANT
    {
        public ushort vt;
        public ushort r1;
        public ushort r2;
        public ushort r3;
        public IntPtr value1;
        public IntPtr value2;
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    public class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDeviceEnumerator
    {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
        int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
    }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDeviceCollection
    {
        int GetCount(out uint pcDevices);
        int Item(uint nDevice, out IMMDevice ppDevice);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDevice
    {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        int OpenPropertyStore(int stgmAccess, out IPropertyStore ppProperties);
        int GetId(out IntPtr ppstrId);
        int GetState(out uint pdwState);
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IPropertyStore
    {
        int GetCount(out uint cProps);
        int GetAt(uint iProp, out PROPERTYKEY pkey);
        int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioEndpointVolume
    {
        int RegisterControlChangeNotify(IntPtr pNotify);
        int UnregisterControlChangeNotify(IntPtr pNotify);
        int GetChannelCount(out uint pnChannelCount);
        int SetMasterVolumeLevel(float fLevelDB, IntPtr pguidEventContext);
        int SetMasterVolumeLevelScalar(float fLevel, IntPtr pguidEventContext);
        int GetMasterVolumeLevel(out float pfLevelDB);
        int GetMasterVolumeLevelScalar(out float pfLevel);
        int SetChannelVolumeLevel(uint nChannel, float fLevelDB, IntPtr pguidEventContext);
        int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, IntPtr pguidEventContext);
        int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
        int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
        int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, IntPtr pguidEventContext);
        int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
    public class CPolicyConfigClient { }

    [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IPolicyConfig
    {
        int GetMixFormat(IntPtr deviceId, IntPtr format);
        int GetDeviceFormat(IntPtr deviceId, int bDefault, IntPtr format);
        int ResetDeviceFormat(IntPtr deviceId);
        int SetDeviceFormat(IntPtr deviceId, IntPtr endpointFormat, IntPtr mixFormat);
        int GetProcessingPeriod(IntPtr deviceId, int bDefault, IntPtr defaultPeriod, IntPtr minimumPeriod);
        int SetProcessingPeriod(IntPtr deviceId, IntPtr period);
        int GetShareMode(IntPtr deviceId, IntPtr mode);
        int SetShareMode(IntPtr deviceId, int mode);
        int GetPropertyValue(IntPtr deviceId, IntPtr key, IntPtr pv);
        int SetPropertyValue(IntPtr deviceId, IntPtr key, IntPtr pv);
        int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int role);
    }

    public static class Native
    {
        private const int DEVICE_STATE_ACTIVE = 0x1;
        private const int eRender = 0;
        private const int eMultimedia = 1;
        private const int CLSCTX_ALL = 23;
        private const int STGM_READ = 0;
        private const int VT_LPWSTR = 31;

        private static readonly Guid IID_IAudioEndpointVolume = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
        private static readonly Guid IID_IPropertyStore = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
        private static readonly PROPERTYKEY PKEY_Device_FriendlyName = new PROPERTYKEY
        {
            fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"),
            pid = 14
        };

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PROPVARIANT pvar);

        private static IMMDeviceEnumerator GetEnumerator()
        {
            return (IMMDeviceEnumerator)(new MMDeviceEnumerator());
        }

        private static string GetDeviceId(IMMDevice device)
        {
            IntPtr ptr;
            int hr = device.GetId(out ptr);
            if (hr < 0 || ptr == IntPtr.Zero) return "";
            try { return Marshal.PtrToStringUni(ptr) ?? ""; }
            finally { Marshal.FreeCoTaskMem(ptr); }
        }

        private static string GetDeviceName(IMMDevice device, string fallback)
        {
            IPropertyStore store;
            int hr = device.OpenPropertyStore(STGM_READ, out store);
            if (hr < 0 || store == null) return fallback;
            PROPVARIANT pv = new PROPVARIANT();
            PROPERTYKEY key = PKEY_Device_FriendlyName;
            try
            {
                hr = store.GetValue(ref key, out pv);
                if (hr >= 0 && pv.vt == VT_LPWSTR && pv.value1 != IntPtr.Zero)
                {
                    return Marshal.PtrToStringUni(pv.value1) ?? fallback;
                }
            }
            finally
            {
                if (pv.vt != 0) PropVariantClear(ref pv);
            }
            return fallback;
        }

        private static IAudioEndpointVolume GetVolumeInterface(IMMDevice device)
        {
            object obj;
            Guid iid = IID_IAudioEndpointVolume;
            int hr = device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out obj);
            if (hr < 0 || obj == null) return null;
            return (IAudioEndpointVolume)obj;
        }

        public static string GetDefaultId()
        {
            IMMDevice dev;
            int hr = GetEnumerator().GetDefaultAudioEndpoint(eRender, eMultimedia, out dev);
            if (hr < 0 || dev == null) return "";
            return GetDeviceId(dev);
        }

        public static List<AudioDeviceInfo> List()
        {
            var result = new List<AudioDeviceInfo>();
            IMMDeviceCollection collection;
            int hr = GetEnumerator().EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, out collection);
            if (hr < 0 || collection == null) return result;

            string defaultId = GetDefaultId();
            uint count;
            hr = collection.GetCount(out count);
            if (hr < 0) return result;

            for (uint i = 0; i < count; i++)
            {
                IMMDevice dev;
                hr = collection.Item(i, out dev);
                if (hr < 0 || dev == null) continue;
                string id = GetDeviceId(dev);
                string name = GetDeviceName(dev, "Output device " + (i + 1));
                int volume = 0;
                bool muted = false;
                IAudioEndpointVolume vol = GetVolumeInterface(dev);
                if (vol != null)
                {
                    float level;
                    if (vol.GetMasterVolumeLevelScalar(out level) >= 0)
                    {
                        volume = (int)Math.Round(level * 100.0);
                        if (volume < 0) volume = 0;
                        if (volume > 100) volume = 100;
                    }
                    bool m;
                    if (vol.GetMute(out m) >= 0) muted = m;
                }
                result.Add(new AudioDeviceInfo
                {
                    id = id,
                    name = name,
                    volume = volume,
                    muted = muted,
                    isDefault = string.Equals(id, defaultId, StringComparison.OrdinalIgnoreCase)
                });
            }
            return result;
        }

        public static bool SetVolume(string deviceId, int volume)
        {
            IMMDevice dev;
            int hr = GetEnumerator().GetDevice(deviceId, out dev);
            if (hr < 0 || dev == null) return false;
            IAudioEndpointVolume vol = GetVolumeInterface(dev);
            if (vol == null) return false;
            float level = Math.Max(0f, Math.Min(100f, (float)volume)) / 100f;
            return vol.SetMasterVolumeLevelScalar(level, IntPtr.Zero) >= 0;
        }

        public static bool SetMute(string deviceId, bool muted)
        {
            IMMDevice dev;
            int hr = GetEnumerator().GetDevice(deviceId, out dev);
            if (hr < 0 || dev == null) return false;
            IAudioEndpointVolume vol = GetVolumeInterface(dev);
            if (vol == null) return false;
            return vol.SetMute(muted, IntPtr.Zero) >= 0;
        }

        public static bool SetDefault(string deviceId)
        {
            IMMDevice dev;
            int hr = GetEnumerator().GetDevice(deviceId, out dev);
            if (hr < 0 || dev == null) return false;
            IPolicyConfig cfg = (IPolicyConfig)(new CPolicyConfigClient());
            int hrConsole = cfg.SetDefaultEndpoint(deviceId, 0);
            int hrMultimedia = cfg.SetDefaultEndpoint(deviceId, 1);
            int hrComms = cfg.SetDefaultEndpoint(deviceId, 2);
            return hrConsole >= 0 && hrMultimedia >= 0 && hrComms >= 0;
        }
    }
}
'@

$loaded = $false
try {
  Add-Type -TypeDefinition $src -Language CSharp | Out-Null
  $loaded = $true
} catch {
  # Worker stays alive and reports this error for each request.
}

function Invoke-AudioRequest($req) {
  if (-not $loaded) {
    return [ordered]@{ status = 'error'; message = 'Failed to load Core Audio helper' }
  }
  try {
    $action = if ($req.action) { ([string]$req.action).ToLowerInvariant() } else { 'list' }
    $deviceId = if ($req.deviceId) { [string]$req.deviceId } else { '' }

    switch ($action) {
      'set-volume' {
        $volume = -1
        if ($null -ne $req.volume) { $volume = [int]$req.volume }
        if ([string]::IsNullOrWhiteSpace($deviceId) -or $volume -lt 0 -or $volume -gt 100) {
          return [ordered]@{ status = 'error'; message = 'Invalid device or volume' }
        }
        if (-not [IslandAudioNative.Native]::SetVolume($deviceId, $volume)) {
          return [ordered]@{ status = 'error'; message = 'Failed to set volume' }
        }
        return [ordered]@{ status = 'ok'; action = 'set-volume'; deviceId = $deviceId; volume = $volume }
      }
      'set-mute' {
        if ([string]::IsNullOrWhiteSpace($deviceId)) {
          return [ordered]@{ status = 'error'; message = 'Invalid device' }
        }
        $muted = [bool]$req.muted
        if (-not [IslandAudioNative.Native]::SetMute($deviceId, $muted)) {
          return [ordered]@{ status = 'error'; message = 'Failed to set mute' }
        }
        return [ordered]@{ status = 'ok'; action = 'set-mute'; deviceId = $deviceId; muted = $muted }
      }
      'set-default' {
        if ([string]::IsNullOrWhiteSpace($deviceId)) {
          return [ordered]@{ status = 'error'; message = 'Invalid device' }
        }
        if (-not [IslandAudioNative.Native]::SetDefault($deviceId)) {
          return [ordered]@{ status = 'error'; message = 'Failed to set default output' }
        }
      }
      default { }
    }

    $devices = @([IslandAudioNative.Native]::List())
    $defaultId = [IslandAudioNative.Native]::GetDefaultId()
    return [ordered]@{
      status    = 'ok'
      defaultId = $defaultId
      devices   = $devices
    }
  } catch {
    return [ordered]@{ status = 'error'; message = 'Audio operation failed' }
  }
}

function Write-Response($Object) {
  $json = ConvertTo-Json -InputObject $Object -Compress -Depth 5
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

if ($Worker) {
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $id = $null
    try {
      $req = ConvertFrom-Json -InputObject $line
      $id = $req.id
      $res = Invoke-AudioRequest $req
    } catch {
      $res = [ordered]@{ status = 'error'; message = 'Invalid request' }
    }
    $out = [ordered]@{ id = $id }
    foreach ($key in $res.Keys) { $out[$key] = $res[$key] }
    Write-Response $out
  }
} else {
  Write-Response (Invoke-AudioRequest @{ action = 'list' })
}
