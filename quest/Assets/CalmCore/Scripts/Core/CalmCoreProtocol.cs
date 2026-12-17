// CalmCore wire protocol, version 1. C# twin of app/lib/core/protocol.dart.
// Plain C# (no UnityEngine) so it also builds in quest/QuestSim for testing.
using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CalmCore.Net
{
    public static class Protocol
    {
        public const int Version = 1;
        public const int HubPort = 8765;
        public const string WsPath = "/ws";
        public const int BeaconPort = 8766;
    }

    public static class MsgType
    {
        public const string Hello = "hello";
        public const string Welcome = "welcome";
        public const string Ping = "ping";
        public const string Pong = "pong";
        public const string IntensitySet = "intensity.set";
        public const string HubBeacon = "hub.beacon";
    }

    public static class Role
    {
        public const string Quest = "quest";
        public const string Phone = "phone";
        public const string Tool = "tool";
    }

    public sealed class Message
    {
        public string Type;
        public string From;
        public long Ts;
        public JObject Payload;

        public Message(string type, string from, JObject payload = null)
        {
            Type = type;
            From = from;
            Ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            Payload = payload ?? new JObject();
        }

        public string Encode()
        {
            var obj = new JObject
            {
                ["type"] = Type,
                ["from"] = From,
                ["ts"] = Ts,
                ["payload"] = Payload,
            };
            return obj.ToString(Formatting.None);
        }

        /// <summary>Returns null when the text is not a valid CalmCore message.</summary>
        public static Message TryDecode(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return null;
            try
            {
                if (!(JToken.Parse(raw) is JObject obj)) return null;
                if (obj["type"]?.Type != JTokenType.String) return null;
                var msg = new Message(
                    (string)obj["type"],
                    obj["from"]?.Type == JTokenType.String ? (string)obj["from"] : "",
                    obj["payload"] as JObject);
                msg.Ts = obj["ts"]?.Type == JTokenType.Integer ? (long)obj["ts"] : 0;
                return msg;
            }
            catch (JsonException)
            {
                return null;
            }
        }

        public double? GetNumber(string key)
        {
            var token = Payload[key];
            if (token == null) return null;
            if (token.Type == JTokenType.Float || token.Type == JTokenType.Integer) return (double)token;
            return null;
        }

        public string GetString(string key)
        {
            var token = Payload[key];
            return token != null && token.Type == JTokenType.String ? (string)token : null;
        }
    }

    public readonly struct HubAddress : IEquatable<HubAddress>
    {
        public readonly string Host;
        public readonly int Port;
        public readonly string Name;

        public HubAddress(string host, int port, string name = "CalmCore hub")
        {
            Host = host;
            Port = port;
            Name = name;
        }

        public Uri WsUri => new UriBuilder("ws", Host, Port, Protocol.WsPath).Uri;

        /// <summary>Reads "192.168.1.20", "192.168.1.20:8765" or "ws://host:port/ws".</summary>
        public static bool TryParse(string input, out HubAddress address)
        {
            address = default;
            if (string.IsNullOrWhiteSpace(input)) return false;
            var text = input.Trim();
            if (!text.Contains("://")) text = "ws://" + text;
            if (!Uri.TryCreate(text, UriKind.Absolute, out var uri) || string.IsNullOrEmpty(uri.Host)) return false;
            var port = uri.IsDefaultPort ? Protocol.HubPort : uri.Port;
            address = new HubAddress(uri.Host, port);
            return true;
        }

        public bool Equals(HubAddress other) => Host == other.Host && Port == other.Port;
        public override bool Equals(object obj) => obj is HubAddress other && Equals(other);
        public override int GetHashCode() => (Host ?? "").GetHashCode() * 31 + Port;
        public override string ToString() => $"{Host}:{Port}";
    }
}
