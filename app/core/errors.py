class AnalysisError(ValueError):
    def __init__(self, code, message, status=422, hint=None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.hint = hint
