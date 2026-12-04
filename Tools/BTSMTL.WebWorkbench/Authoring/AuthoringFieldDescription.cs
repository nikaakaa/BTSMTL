using BTSMTL.Authoring.Graph;
using Newtonsoft.Json.Linq;

namespace BTSMTL.WebWorkbench;

public static class AuthoringFieldDescription
{
    public static JObject Stored(JObject source, GraphAuthoringMember member, JObject field) =>
        Stored(source, member.SerializedMemberPath.Single(), field);

    public static JObject Stored(JObject source, string name, JObject field) =>
        new() { ["member"] = name, ["value"] = source[name], ["shape"] = null, ["fields"] = new JArray(field) };

    public static JObject Metadata(GraphAuthoringMember member) =>
        Metadata(member.Metadata, member.SerializedMemberPath, member.ValueType);

    public static JObject Metadata(GraphAuthoringFieldAttribute field, IReadOnlyList<string> path, Type valueType) => new()
    {
        ["fieldId"] = field.FieldId,
        ["displayName"] = field.DisplayName,
        ["serializedMemberPath"] = new JArray(path),
        ["type"] = valueType.Name, ["clrType"] = valueType.FullName,
        ["valueKind"] = field.ValueKind.ToString(),
        ["authoringVisible"] = field.AuthoringVisible,
        ["readOnly"] = field.ReadOnly, ["optional"] = field.Optional,
        ["pickerKind"] = field.PickerKind, ["pickerOwnerField"] = field.PickerOwnerField,
        ["resourceReference"] = null, ["objectSelection"] = null,
        ["visibleWhenField"] = null, ["visibleWhenValue"] = null, ["objectType"] = null,
        ["allowedValues"] = null, ["flowOutputList"] = false, ["selectedSubtype"] = null, ["subtypes"] = new JArray(),
        ["choicesTarget"] = field.PickerKind is null ? null : "value",
        ["choiceKind"] = null, ["choicesAvailability"] = null, ["choices"] = null,
        ["graphTargets"] = new JArray(), ["references"] = new JArray()
    };
}
