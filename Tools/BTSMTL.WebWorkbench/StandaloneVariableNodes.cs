using BTSMTL.Authoring.Blackboard;
using BTSMTL.Authoring.Graph;
using BTSMTL.Compilation;
using BTSMTL.Graphs;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

sealed class StandaloneVariableNodeType(Type type, string displayName, CompileValueType valueType)
{
    readonly GraphAuthoringMember m_Owner = GraphAuthoringMemberBindings.Contract(type)["ownerId"];
    readonly GraphAuthoringMember m_Variable = GraphAuthoringMemberBindings.Contract(type)["variableId"];

    public Type Type => type;
    public string DisplayName => displayName;

    public static IReadOnlyDictionary<string, StandaloneVariableNodeType> All { get; } = CompileValueTypes.All
        .SelectMany(value => new[]
        {
            Describe(typeof(BtsmtlVariableGetFlowNode<>), "读取图变量", value),
            Describe(typeof(BtsmtlVariableSetFlowNode<>), "写入图变量", value)
        }).ToDictionary(entry => entry.Name, entry => entry.Description, StringComparer.Ordinal);

    static (string Name, StandaloneVariableNodeType Description) Describe(
        Type definition, string label, CompileValueType value)
    {
        Type argument = CompileValueTypes.ClrType(value);
        string name = definition.Name[..definition.Name.IndexOf('`')] + "<" + argument.Name + ">";
        return (name, new(definition.MakeGenericType(argument), $"{label} ({CompileValueTypes.Id(value)})", value));
    }

    public IBtsmtlVariableFlowNode Create(JObject source)
    {
        var node = (IBtsmtlVariableFlowNode)Activator.CreateInstance(type)!;
        node.ConfigureVariable((string?)source[m_Owner.SerializedMemberPath.Single()],
            (string?)source[m_Variable.SerializedMemberPath.Single()]);
        return node;
    }

    public void Initialize(JObject source)
    {
        source[m_Owner.SerializedMemberPath.Single()] ??= JValue.CreateNull();
        source[m_Variable.SerializedMemberPath.Single()] ??= JValue.CreateNull();
    }

    public IEnumerable<JObject> Fields(JObject source, BtsmtlGraphVariableDeclarations? owner)
    {
        JObject ownerField = Metadata(m_Owner);
        ownerField["choiceKind"] = null;
        ownerField["choicesAvailability"] = null;
        ownerField["choices"] = null;

        JObject variableField = Metadata(m_Variable);
        JArray choices = owner is null ? new() : new(owner.Variables
            .Where(variable => variable.Declaration.Scope == PipelineBlackboardVariableScope.Graph &&
                valueType.SameType(variable.ValueType))
            .Select(variable => new JObject
            {
                ["value"] = variable.VariableId,
                ["name"] = variable.Name,
                ["detail"] = CompileValueTypes.Id(valueType),
                ["source"] = owner.OwnerId,
                ["conflict"] = null,
                ["targets"] = new JArray(),
                ["associated"] = new JArray(new JObject
                {
                    ["fieldId"] = m_Owner.Metadata.FieldId,
                    ["serializedMemberPath"] = new JArray(m_Owner.SerializedMemberPath),
                    ["value"] = owner.OwnerId
                })
            }));
        variableField["choiceKind"] = m_Variable.Metadata.PickerKind;
        variableField["choicesAvailability"] = new JObject
        {
            ["available"] = choices.Count != 0,
            ["reason"] = owner is null ? "这张图的变量声明文档不存在。" : choices.Count == 0
                ? $"先在黑板添加 {CompileValueTypes.Id(valueType)} 类型的图作用域变量。" : null
        };
        variableField["choices"] = choices;
        yield return StoredField(m_Owner, ownerField);
        yield return StoredField(m_Variable, variableField);

        JObject StoredField(GraphAuthoringMember member, JObject field)
        {
            string name = member.SerializedMemberPath.Single();
            return new()
            {
                ["member"] = name, ["value"] = source[name], ["shape"] = null, ["fields"] = new JArray(field)
            };
        }
    }

    static JObject Metadata(GraphAuthoringMember member) => new()
    {
        ["fieldId"] = member.Metadata.FieldId,
        ["displayName"] = member.Metadata.DisplayName,
        ["serializedMemberPath"] = new JArray(member.SerializedMemberPath),
        ["type"] = member.ValueType.Name, ["clrType"] = member.ValueType.FullName,
        ["valueKind"] = member.Metadata.ValueKind.ToString(),
        ["authoringVisible"] = member.Metadata.AuthoringVisible,
        ["readOnly"] = member.Metadata.ReadOnly, ["optional"] = member.Metadata.Optional,
        ["pickerKind"] = member.Metadata.PickerKind, ["pickerOwnerField"] = member.Metadata.PickerOwnerField,
        ["resourceReference"] = null, ["objectSelection"] = null,
        ["visibleWhenField"] = null, ["visibleWhenValue"] = null, ["objectType"] = null,
        ["allowedValues"] = null, ["flowOutputList"] = false, ["selectedSubtype"] = null, ["subtypes"] = new JArray(),
        ["choicesTarget"] = member.Metadata.PickerKind is null ? null : "value",
        ["graphTargets"] = new JArray(), ["references"] = new JArray()
    };
}
