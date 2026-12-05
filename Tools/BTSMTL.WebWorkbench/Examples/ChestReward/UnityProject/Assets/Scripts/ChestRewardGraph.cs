using System;
using System.IO;
using System.Linq;
using UnityEngine;

namespace BTSMTL.Examples.ChestReward
{
    internal static class ChestRewardGraph
    {
        internal static int Read(string path)
        {
            var graph = JsonUtility.FromJson<Graph>(File.ReadAllText(path));
            var entry = graph.EntryDeclarations.Single(item => item.m_EntryId == "start");
            var start = graph.allNodes.Single(node => node.UID == entry.m_NodeId);
            var connection = start.outConnections.Single(edge =>
                edge.sourcePortID == "Output" && edge.targetPortID == "in");
            var reward = graph.allNodes.Single(node => node.UID == connection.targetNode);
            if (reward.type != "chest.give-coins" || reward.parameters == null)
                throw new InvalidDataException("The chest must connect to a Give Coins node with an amount.");

            int amount = reward.parameters.amount;
            if (amount < 0)
                throw new InvalidDataException("The coin reward must be zero or greater.");

            return amount;
        }

        [Serializable]
        private sealed class Graph
        {
            public Entry[] EntryDeclarations;
            public Node[] allNodes;
        }

        [Serializable]
        private sealed class Entry
        {
            public string m_EntryId;
            public string m_NodeId;
        }

        [Serializable]
        private sealed class Node
        {
            public string UID;
            public string type;
            public Connection[] outConnections;
            public RewardParameters parameters;
        }

        [Serializable]
        private sealed class Connection
        {
            public string sourcePortID;
            public string targetPortID;
            public string targetNode;
        }

        [Serializable]
        private sealed class RewardParameters
        {
            public int amount;
        }
    }
}
