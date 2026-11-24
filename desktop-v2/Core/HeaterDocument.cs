namespace Life.Core;

public sealed record DocumentVersion(string Generation, int Revision);
public sealed record HeaterDocument(bool Ok, HeaterSchedule Schedule, DocumentVersion? Version);
public sealed record HeaterWrite(string OperationId, string UpdatedAt, DocumentVersion? Expected, HeaterSchedule Schedule);
