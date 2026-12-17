// Put this on one GameObject in the Quest scene. It finds the Mac hub,
// stays connected, and exposes the live values to other scripts.
using CalmCore.Net;
using UnityEngine;

namespace CalmCore
{
    public sealed class CalmCoreClient : MonoBehaviour
    {
        [Tooltip("Leave empty to find the Mac automatically. Otherwise e.g. 192.168.1.20:8765")]
        [SerializeField] private string manualHubAddress = "";

        [SerializeField] private string deviceName = "Meta Quest 3";

        private HubDiscovery _discovery;
        private HubConnection _connection;

        public ConnectionStatus Status => _connection?.Status ?? ConnectionStatus.Idle;
        public float Intensity => (float)(_connection?.Intensity ?? 0);
        public double? RttMs => _connection?.RttMs;
        public string HubName => _connection?.HubName;
        public string Target => _connection?.Target?.ToString();

        private void Start()
        {
            _connection = new HubConnection(deviceName, Role.Quest, "quest");

            if (HubAddress.TryParse(manualHubAddress, out var manual))
            {
                _connection.ConnectTo(manual);
                return;
            }

            _discovery = new HubDiscovery();
            try
            {
                _discovery.Start();
            }
            catch (System.Exception e)
            {
                Debug.LogWarning($"[CalmCore] Discovery could not start ({e.Message}). Set a manual hub address.");
            }
        }

        private void Update()
        {
            if (_discovery == null) return;
            // Always take the newest beacon; ConnectTo ignores the same address.
            while (_discovery.TryGetFound(out var found))
            {
                _connection.ConnectTo(found);
            }
        }

        private void OnDestroy()
        {
            _discovery?.Dispose();
            _connection?.Dispose();
        }
    }
}
