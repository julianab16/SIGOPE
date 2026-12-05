def evidence_file_error(file):
    from operations_suite.models import SystemParameter

    params = SystemParameter.get_solo()
    max_bytes = params.max_evidence_size_mb * 1024 * 1024
    if file.size > max_bytes:
        return f"El archivo supera el tamaño máximo configurado ({params.max_evidence_size_mb} MB)."

    extension = file.name.lower().rsplit(".", 1)[-1] if "." in file.name else ""
    formats = params.allowed_evidence_formats or SystemParameter.DEFAULT_FORMATS
    allowed = [fmt.lower().lstrip(".") for fmt in formats]
    if extension not in allowed:
        return f"Formato '{extension}' no permitido. Formatos válidos: {', '.join(allowed)}."
    return None