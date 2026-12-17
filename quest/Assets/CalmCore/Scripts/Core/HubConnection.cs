// WebSocket connection from the Quest to the Mac hub, with automatic
// reconnect. C# twin of app/lib/core/hub_client.dart. Plain C#: all network
// work runs on background tasks and Unity reads the thread-safe properties.
using System;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace CalmCore.Net
{
    public enum ConnectionStatus { Idle, Connecting, Connected, Reconnecting }

    public sealed class HubConnection : IDisposable
    {
        private readonly object _lock = new object();
        private readonly SemaphoreSlim _sendLock = new SemaphoreSlim(1, 1);
        private CancellationTokenSource _runCts;
        private HubAddress? _target;

        private ConnectionStatus _status = ConnectionStatus.Idle;
        private double _intensity;
        private double? _rttMs;
        private string _hubName;
        private string _deviceId;

        public HubConnection(string name, string role = Role.Quest, string platform = "quest")
        {
            Name = name;
            DeviceRole = role;
            Platform = platform;
        }

        public string Name { get; }
        public string DeviceRole { get; }
        public string Platform { get; }

        /// <summary>Wait before trying again after a failed or lost connection.</summary>
        public TimeSpan RetryDelay { get; set; } = TimeSpan.FromSeconds(1);

        /// <summary>The hub pings every 2 s; silence this long means the link is dead.</summary>
        public TimeSpan SilenceTimeout { get; set; } = TimeSpan.FromSeconds(6);

        public ConnectionStatus Status { get { lock (_lock) return _status; } }
        public double Intensity { get { lock (_lock) return _intensity; } }
        public double? RttMs { get { lock (_lock) return _rttMs; } }
        public string HubName { get { lock (_lock) return _hubName; } }
        public string DeviceId { get { lock (_lock) return _deviceId; } }
        public HubAddress? Target { get { lock (_lock) return _target; } }

        /// <summary>Connect and keep reconnecting. Calling again with a new address switches hubs.</summary>
        public void ConnectTo(HubAddress address)
        {
            lock (_lock)
            {
                if (_target.HasValue && _target.Value.Equals(address) && _status != ConnectionStatus.Idle) return;
                _target = address;
            }
            _runCts?.Cancel();
            _runCts = new CancellationTokenSource();
            var token = _runCts.Token;
            Task.Run(() => RunAsync(address, token));
        }

        public void Disconnect()
        {
            _runCts?.Cancel();
            _runCts = null;
            lock (_lock)
            {
                _target = null;
                _status = ConnectionStatus.Idle;
            }
        }

        public void Dispose() => Disconnect();

        private async Task RunAsync(HubAddress address, CancellationToken token)
        {
            var firstTry = true;
            while (!token.IsCancellationRequested)
            {
                SetStatus(firstTry ? ConnectionStatus.Connecting : ConnectionStatus.Reconnecting, token);
                firstTry = false;
                using (var socket = new ClientWebSocket())
                {
                    try
                    {
                        using (var connectCts = CancellationTokenSource.CreateLinkedTokenSource(token))
                        {
                            connectCts.CancelAfter(TimeSpan.FromSeconds(4));
                            await socket.ConnectAsync(address.WsUri, connectCts.Token).ConfigureAwait(false);
                        }
                        await SendAsync(socket, MsgType.Hello, new JObject
                        {
                            ["name"] = Name,
                            ["role"] = DeviceRole,
                            ["platform"] = Platform,
                            ["protocol"] = Protocol.Version,
                        }, token).ConfigureAwait(false);
                        await ReceiveLoopAsync(socket, token).ConfigureAwait(false);
                    }
                    catch (Exception) when (!token.IsCancellationRequested)
                    {
                        // Connection failed or dropped: fall through to retry.
                    }
                    catch (Exception)
                    {
                        // Cancelled by Disconnect or a new ConnectTo.
                    }
                    finally
                    {
                        if (token.IsCancellationRequested && socket.State == WebSocketState.Open)
                        {
                            try
                            {
                                await socket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None)
                                    .ConfigureAwait(false);
                            }
                            catch (Exception) { }
                        }
                    }
                }
                if (token.IsCancellationRequested) return;
                SetStatus(ConnectionStatus.Reconnecting, token);
                try
                {
                    await Task.Delay(RetryDelay, token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }
            }
        }

        private async Task ReceiveLoopAsync(ClientWebSocket socket, CancellationToken token)
        {
            var buffer = new byte[8192];
            while (socket.State == WebSocketState.Open && !token.IsCancellationRequested)
            {
                using (var ms = new MemoryStream())
                using (var silence = CancellationTokenSource.CreateLinkedTokenSource(token))
                {
                    silence.CancelAfter(SilenceTimeout);
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), silence.Token).ConfigureAwait(false);
                        if (result.MessageType == WebSocketMessageType.Close) return;
                        ms.Write(buffer, 0, result.Count);
                    } while (!result.EndOfMessage);

                    if (result.MessageType == WebSocketMessageType.Text)
                    {
                        await HandleAsync(socket, Message.TryDecode(Encoding.UTF8.GetString(ms.ToArray())), token)
                            .ConfigureAwait(false);
                    }
                }
            }
        }

        private async Task HandleAsync(ClientWebSocket socket, Message msg, CancellationToken token)
        {
            if (msg == null) return;
            switch (msg.Type)
            {
                case MsgType.Welcome:
                    lock (_lock)
                    {
                        _deviceId = msg.GetString("deviceId");
                        _hubName = msg.GetString("hubName");
                        _intensity = Clamp01(msg.GetNumber("intensity") ?? _intensity);
                        _status = ConnectionStatus.Connected;
                    }
                    break;
                case MsgType.Ping:
                    await SendAsync(socket, MsgType.Pong, new JObject { ["id"] = msg.Payload["id"] }, token).ConfigureAwait(false);
                    var last = msg.GetNumber("lastRttMs");
                    if (last.HasValue) lock (_lock) _rttMs = last;
                    break;
                case MsgType.IntensitySet:
                    var value = msg.GetNumber("value");
                    if (value.HasValue) lock (_lock) _intensity = Clamp01(value.Value);
                    break;
            }
        }

        private async Task SendAsync(ClientWebSocket socket, string type, JObject payload, CancellationToken token)
        {
            if (socket.State != WebSocketState.Open) return;
            var bytes = Encoding.UTF8.GetBytes(new Message(type, DeviceId ?? Name, payload).Encode());
            await _sendLock.WaitAsync(token).ConfigureAwait(false);
            try
            {
                await socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, token)
                    .ConfigureAwait(false);
            }
            finally
            {
                _sendLock.Release();
            }
        }

        private void SetStatus(ConnectionStatus status, CancellationToken token)
        {
            if (token.IsCancellationRequested) return;
            lock (_lock) _status = status;
        }

        private static double Clamp01(double v) => v < 0 ? 0 : v > 1 ? 1 : v;
    }
}
