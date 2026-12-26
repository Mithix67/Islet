using System;
using System.IO;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;

public static class ThumbnailHelper
{
  private const int MaxThumbBytes = 512 * 1024;

  public static string GetThumbDataUrl(string appId, string title, string artist)
  {
    try
    {
      var manager = Await(GlobalSystemMediaTransportControlsSessionManager.RequestAsync());
      var session = manager.GetCurrentSession();
      if (session == null) return string.Empty;

      var props = Await(session.TryGetMediaPropertiesAsync());
      if (props == null || props.Thumbnail == null) return string.Empty;

      var thumbnail = props.Thumbnail;
      if (thumbnail.Size > MaxThumbBytes) return string.Empty;

      var stream = Await(thumbnail.OpenReadAsync());
      if (stream == null) return string.Empty;

      var input = stream.GetInputStreamAt(0);
      using (var readStream = System.IO.WindowsRuntimeStreamExtensions.AsStreamForRead(input))
      using (var output = new MemoryStream())
      {
        readStream.CopyTo(output);
        var bytes = output.ToArray();
        if (bytes.Length == 0) return string.Empty;

        var mime = string.IsNullOrWhiteSpace(stream.ContentType) ? "image/jpeg" : stream.ContentType;
        return "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
      }
    }
    catch
    {
      return string.Empty;
    }
  }

  private static T Await<T>(IAsyncOperation<T> operation)
  {
    var task = operation.AsTask();
    task.Wait(-1);
    return task.Result;
  }
}