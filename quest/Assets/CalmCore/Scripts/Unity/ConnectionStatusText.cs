// Shows connection status in the headset on a world-space TextMesh, so you
// can tell from inside VR whether the Mac is connected.
using CalmCore.Net;
using UnityEngine;

namespace CalmCore
{
    [RequireComponent(typeof(TextMesh))]
    public sealed class ConnectionStatusText : MonoBehaviour
    {
        [SerializeField] private CalmCoreClient client;
        private TextMesh _text;

        private void Awake()
        {
            _text = GetComponent<TextMesh>();
            if (client == null) client = FindAnyObjectByType<CalmCoreClient>();
        }

        private void Update()
        {
            if (client == null)
            {
                _text.text = "No CalmCoreClient in scene";
                return;
            }
            var status = client.Status switch
            {
                ConnectionStatus.Connected => $"Connected to {client.HubName ?? "Mac"}",
                ConnectionStatus.Connecting => $"Connecting to {client.Target}…",
                ConnectionStatus.Reconnecting => $"Reconnecting to {client.Target}…",
                _ => "Looking for the Mac…",
            };
            var rtt = client.RttMs.HasValue ? $"{client.RttMs.Value:0.0} ms" : "…";
            _text.text = $"{status}\nRound trip {rtt}\nIntensity {client.Intensity:0.00}";
        }
    }
}
