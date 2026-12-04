using System.Text.Json.Serialization;

namespace BTSMTL.WebWorkbench;

public sealed record AuthoringMacroParameter(string? Id, string Name, string Type);
public sealed record AuthoringGraphMacroInterface(AuthoringMacroParameter[] Inputs, AuthoringMacroParameter[] Outputs,
    string[] ValueTypes);

public sealed record AuthoringMacroInterfaceEdit([property: JsonRequired] AuthoringDocumentEditingView EditingView,
    [property: JsonRequired] string DocumentPath, [property: JsonRequired] AuthoringMacroParameter[] Inputs,
    [property: JsonRequired] AuthoringMacroParameter[] Outputs);
