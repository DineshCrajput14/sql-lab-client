import { Injectable } from "@angular/core";

import {
  HttpInterceptor,
  HttpRequest,
  HttpHandler,
  HttpEvent,
  HttpResponse,
  HttpErrorResponse,
} from "@angular/common/http";

import { Observable, from, mergeMap, catchError, throwError } from "rxjs";

import { environment } from "src/environments/environment";

@Injectable()
export class ResponseEncryptionInterceptor implements HttpInterceptor {
  intercept(
    req: HttpRequest<any>,
    next: HttpHandler
  ): Observable<HttpEvent<any>> {
    const isApiUrl = req.url.startsWith(environment.apiBasePath);

    if (!isApiUrl) {
      return next.handle(req);
    }

    const isBinaryRequest =
      req.responseType === "blob" ||
      req.responseType === "arraybuffer" ||
      req.responseType === "text";

    const modifiedRequest = req.clone({
      setHeaders: isBinaryRequest
        ? { "X-Skip-Response-Encryption": "true" }
        : { "X-Encrypt-Response": "true" },
    });

    return next.handle(modifiedRequest).pipe(
      mergeMap((event) => {
        if (
          event instanceof HttpResponse &&
          event.headers.get("X-Response-Encrypted") === "1"
        ) {
          return from(this.decryptResponse(event.body)).pipe(
            mergeMap((decryptedBody) =>
              from([event.clone({ body: decryptedBody })])
            )
          );
        }

        return from([event]);
      }),

      catchError((error) => {
        if (
          error instanceof HttpErrorResponse &&
          error.headers.get("X-Response-Encrypted") === "1"
        ) {
          return from(this.decryptResponse(error.error)).pipe(
            mergeMap((decryptedBody) =>
              throwError(
                () =>
                  new HttpErrorResponse({
                    error: decryptedBody,
                    headers: error.headers,
                    status: error.status,
                    statusText: error.statusText,
                    url: error.url || undefined,
                  })
              )
            )
          );
        }

        return throwError(() => error);
      })
    );
  }

  private async decryptResponse(envelope: any): Promise<any> {
    if (!envelope || envelope.__encrypted !== true) {
      return envelope;
    }

    const keyBytes = this.hexToBytes(environment.apiResponseEncryptionKey);

    const iv = this.base64ToBytes(envelope.iv);
    const encryptedData = this.base64ToBytes(envelope.data);

    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "AES-GCM" },
      false,
      ["decrypt"]
    );

    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      cryptoKey,
      encryptedData
    );

    const decryptedText = new TextDecoder().decode(decryptedBuffer);

    return JSON.parse(decryptedText);
  }

  private base64ToBytes(value: string): Uint8Array {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
  }

  private hexToBytes(hex: string): Uint8Array {
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
      throw new Error(
        "Invalid AES encryption key. Expected 64 hexadecimal characters."
      );
    }

    const bytes = new Uint8Array(32);

    for (let i = 0; i < 32; i++) {
      bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    }

    return bytes;
  }
}
