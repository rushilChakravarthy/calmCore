// Pretend Quest. Usage:
//   dotnet run                       find the hub by its UDP beacon
//   dotnet run -- 192.168.1.20       connect to this address
//   dotnet run -- --selftest         protocol checks only, no network
using System;
using System.Threading;
using CalmCore.Net;

static class Program
{
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--selftest") return SelfTest();

        var connection = new HubConnection("QuestSim", Role.Quest, "questsim");
        HubDiscovery discovery = null;
        if (args.Length > 0 && HubAddress.TryParse(args[0], out var manual))
        {
            connection.ConnectTo(manual);
        }
        else
        {
            Console.WriteLine($"Listening for the hub beacon on UDP {Protocol.BeaconPort}…");
            discovery = new HubDiscovery();
            discovery.Start();
        }

        var last = "";
        while (true)
        {
            if (discovery != null)
            {
                while (discovery.TryGetFound(out var found)) connection.ConnectTo(found);
            }
            var line = $"{connection.Status} {connection.Target} intensity={connection.Intensity:0.00} " +
                       $"rtt={(connection.RttMs.HasValue ? connection.RttMs.Value.ToString("0.0") : "…")} ms";
            if (line != last)
            {
                Console.WriteLine(line);
                last = line;
            }
            Thread.Sleep(50);
        }
    }

    static int SelfTest()
    {
        var failures = 0;
        void Check(bool ok, string what)
        {
            Console.WriteLine($"{(ok ? "ok  " : "FAIL")} {what}");
            if (!ok) failures++;
        }

        var m = Message.TryDecode("{\"type\":\"intensity.set\",\"from\":\"hub\",\"ts\":42,\"payload\":{\"value\":0.5}}");
        Check(m != null && m.Type == MsgType.IntensitySet && m.Ts == 42 && m.GetNumber("value") == 0.5, "decodes intensity.set");
        Check(Message.TryDecode("not json") == null, "rejects junk");
        Check(Message.TryDecode("[1,2]") == null, "rejects arrays");
        var round = Message.TryDecode(new Message(MsgType.Pong, "q", new Newtonsoft.Json.Linq.JObject { ["id"] = "p1" }).Encode());
        Check(round != null && round.GetString("id") == "p1", "round-trips pong");
        Check(HubAddress.TryParse("192.168.1.20", out var a) && a.Port == Protocol.HubPort, "parses bare IP");
        Check(HubAddress.TryParse("ws://10.0.0.5:9000/ws", out var b) && b.Host == "10.0.0.5" && b.Port == 9000, "parses ws URL");
        Check(!HubAddress.TryParse("  ", out _), "rejects blank address");
        Check(new HubAddress("10.0.0.5", 9000).WsUri.ToString() == "ws://10.0.0.5:9000/ws", "builds ws URI");
        return failures == 0 ? 0 : 1;
    }
}
