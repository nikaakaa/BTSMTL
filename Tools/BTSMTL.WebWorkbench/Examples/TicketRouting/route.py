import argparse
import json
from pathlib import Path
from zipfile import ZipFile


def destination(node, output_port, input_port):
    links = [edge for edge in node["outConnections"]
             if edge["sourcePortID"] == output_port and edge["targetPortID"] == input_port]
    if len(links) != 1:
        raise ValueError(f'{node["type"]}.{output_port} 需要一条连到 {input_port} 的连接。')
    return links[0]["targetNode"]


def routing_settings(archive):
    with ZipFile(archive) as exported:
        paths = [name for name in exported.namelist()
                 if name.startswith("Graphs/") and name.endswith("/graph.json")]
        if len(paths) != 1:
            raise ValueError("请在示例的「售后工单分派」图中下载数据。")
        graph = json.loads(exported.read(paths[0]))

    nodes = {node["UID"]: node for node in graph["allNodes"]}
    entry = next(node for node in nodes.values() if node["type"] == "BtsmtlEntryFlowNode")
    find = nodes[destination(entry, "Output", "in")]
    dispatch = nodes[destination(find, "next", "in")]
    if (find["type"], dispatch["type"]) != ("support.find-ticket", "support.dispatch-ticket"):
        raise ValueError("示例流程依次连接 start、取得工单和分派工单。")
    if destination(find, "ticket", "ticket") != dispatch["UID"]:
        raise ValueError("请把取得工单的工单输出连到分派工单的工单输入。")
    return dispatch["parameters"]


def main():
    parser = argparse.ArgumentParser(description="使用导出的工单图分派一条工单。")
    parser.add_argument("archive", type=Path, help="编辑器下载的 ZIP")
    parser.add_argument("--ticket", default="T-001", help="项目的工单编号")
    args = parser.parse_args()

    settings = routing_settings(args.archive)
    ticket = {
        "id": args.ticket,
        "assignedQueue": settings["queue"],
        "notifyAssignee": settings["notify"],
        "deadlineMinutes": settings["deadlineMinutes"],
    }
    print(json.dumps(ticket, ensure_ascii=False))


if __name__ == "__main__":
    main()
