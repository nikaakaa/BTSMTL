# 工单分派示例

在浏览器里修改分派规则，再让示例程序用这份数据给工单分配队列。`node-catalog.json` 定义编辑器里的节点和参数，`Authoring` 是可以直接打开的示例图，`route.py` 是项目侧代码。

1. 启动示例后，在左侧 Project 双击「售后工单分派」。
2. 选中「分派工单」，把「目标队列」从「普通售后」改成「工程支持」。点「保存」，再点「下载数据」。
3. 在 `TicketRouting` 目录运行下面的命令。把 ZIP 路径换成你的浏览器实际下载位置。程序只用 Python 3 标准库。

```powershell
python ./route.py "$HOME/Downloads/售后工单分派.zip" --ticket T-001
```

```json
{"id": "T-001", "assignedQueue": "technical-support", "notifyAssignee": true, "deadlineMinutes": 30}
```

把队列改回「普通售后」，重新保存并下载，再用新 ZIP 运行。`assignedQueue` 会变成 `standard-support`。
