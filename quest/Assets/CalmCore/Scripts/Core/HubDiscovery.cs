// Listens for the Mac hub's UDP beacon. Plain C#; CalmCoreClient polls it.
using System;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace CalmCore.Net
{
    public sealed class HubDiscovery : IDisposable
    {
        private readonly int _port;
        private readonly ConcurrentQueue<HubAddress> _found = new ConcurrentQueue<HubAddress>();
        private UdpClient _udp;
        private CancellationTokenSource _cts;

        public HubDiscovery(int port = Protocol.BeaconPort)
        {
            _port = port;
        }

        public string LastError { get; private set; }

        public void Start()
        {
            if (_udp != null) return;
            var udp = new UdpClient { EnableBroadcast = true };
            udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            udp.Client.Bind(new IPEndPoint(IPAddress.Any, _port));
            _udp = udp;
            _cts = new CancellationTokenSource();
            Task.Run(() => ReceiveLoop(udp, _cts.Token));
        }

        /// <summary>Call from the main thread. True when a beacon arrived.</summary>
        public bool TryGetFound(out HubAddress address) => _found.TryDequeue(out address);

        private async Task ReceiveLoop(UdpClient udp, CancellationToken token)
        {
            while (!token.IsCancellationRequested)
            {
                UdpReceiveResult result;
                try
                {
                    result = await udp.ReceiveAsync().ConfigureAwait(false);
                }
                catch (ObjectDisposedException)
                {
                    return;
                }
                catch (SocketException e)
                {
                    LastError = e.Message;
                    if (token.IsCancellationRequested) return;
                    await Task.Delay(500).ConfigureAwait(false);
                    continue;
                }

                var msg = Message.TryDecode(Encoding.UTF8.GetString(result.Buffer));
                if (msg == null || msg.Type != MsgType.HubBeacon) continue;
                var port = msg.GetNumber("port");
                if (port == null) continue;
                _found.Enqueue(new HubAddress(
                    result.RemoteEndPoint.Address.ToString(),
                    (int)port.Value,
                    msg.GetString("name") ?? "CalmCore hub"));
                // Keep the queue short: one fresh beacon is all the client needs.
                while (_found.Count > 4 && _found.TryDequeue(out _)) { }
            }
        }

        public void Stop()
        {
            _cts?.Cancel();
            _udp?.Close();
            _udp = null;
        }

        public void Dispose() => Stop();
    }
}
