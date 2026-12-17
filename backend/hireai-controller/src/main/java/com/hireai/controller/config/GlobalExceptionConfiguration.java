package com.hireai.controller.config;

import com.hireai.utility.exception.AuthenticationFailedException;
import com.hireai.utility.exception.EmailAlreadyRegisteredException;
import com.hireai.utility.result.ResultCode;
import com.hireai.controller.base.WebResult;
import com.hireai.utility.exception.DomainException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

/**
 * Translates exceptions into the unified {@link WebResult} envelope with an
 * appropriate HTTP status. Keeps controllers free of try/catch boilerplate.
 */
@RestControllerAdvice
public class GlobalExceptionConfiguration {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionConfiguration.class);

    @ExceptionHandler(DomainException.class)
    public ResponseEntity<WebResult<Void>> handleDomain(DomainException ex) {
        HttpStatus status = switch (ex.resultCode()) {
            case EXTRACTION_UNAVAILABLE -> HttpStatus.SERVICE_UNAVAILABLE;
            case STALE_PLAN -> HttpStatus.CONFLICT;
            case NOT_FOUND -> HttpStatus.NOT_FOUND;
            case RATE_LIMITED -> HttpStatus.TOO_MANY_REQUESTS;
            // Genuine state conflicts → 409. VALIDATION_ERROR is bad input, so it falls through
            // to the default 400 Bad Request.
            case INSUFFICIENT_BALANCE, DOMAIN_RULE_VIOLATION,
                 IDEMPOTENCY_CONFLICT, SPEND_CAP_EXCEEDED -> HttpStatus.CONFLICT;
            default -> HttpStatus.BAD_REQUEST;
        };
        return ResponseEntity.status(status).body(WebResult.error(ex.resultCode(), ex.getMessage()));
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<WebResult<Void>> handleTypeMismatch(MethodArgumentTypeMismatchException ex) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(WebResult.error(ResultCode.VALIDATION_ERROR,
                        "Invalid value for parameter '" + ex.getName() + "'"));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<WebResult<Void>> handleValidation(MethodArgumentNotValidException ex) {
        String message = ex.getBindingResult().getFieldErrors().stream()
                .findFirst()
                .map(fe -> fe.getField() + ": " + fe.getDefaultMessage())
                .orElse("Validation failed");
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(WebResult.error(ResultCode.VALIDATION_ERROR, message));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<WebResult<Void>> handleUnreadableBody(HttpMessageNotReadableException ex) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(WebResult.error(ResultCode.VALIDATION_ERROR, "Request body is missing or malformed"));
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<WebResult<Void>> handleOversizeUpload(MaxUploadSizeExceededException ex) {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .body(WebResult.error(ResultCode.VALIDATION_ERROR, ex.getMaxUploadSize() > 0
                        ? "Upload exceeds the " + Math.max(1, ex.getMaxUploadSize() / (1024 * 1024)) + " MB limit"
                        : "Upload exceeds the size limit"));
    }

    @ExceptionHandler(AuthenticationFailedException.class)
    public ResponseEntity<WebResult<Void>> handleAuthFailure(AuthenticationFailedException ex) {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(WebResult.error(ResultCode.VALIDATION_ERROR, ex.getMessage()));
    }

    @ExceptionHandler(EmailAlreadyRegisteredException.class)
    public ResponseEntity<WebResult<Void>> handleEmailTaken(EmailAlreadyRegisteredException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(WebResult.error(ResultCode.EMAIL_ALREADY_REGISTERED, ex.getMessage()));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<WebResult<Void>> handleUnexpected(Exception ex) {
        // The client gets an opaque message; the full context must land in the server log.
        log.error("Unhandled exception while serving a request", ex);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(WebResult.error(ResultCode.INTERNAL_ERROR, "Unexpected error"));
    }
}
