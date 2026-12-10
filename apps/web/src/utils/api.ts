export interface APIResponse<T> {
  status: number;
  data: T;
}

interface RequestOptions {
  headers?: Record<string, string | null | undefined>;
}

const defaultHeaders: Record<string, string> = {
  "Content-Type": "application/json",
};

function getBaseUrl(): string {
  return (import.meta.env.PUBLIC_SERVER_API_URL || "").replace(/\/+$/, "");
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: RequestOptions
): Promise<APIResponse<T>> {
  const headers: Record<string, string> = { ...defaultHeaders };

  if (options?.headers) {
    for (const [key, value] of Object.entries(options.headers)) {
      if (typeof value === "string" && value.length > 0) {
        headers[key] = value;
      }
    }
  }

  const response = await fetch(`${getBaseUrl()}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data: unknown = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json();
  }

  return {
    status: response.status,
    data: data as T,
  };
}

export const ClientAPI = {
  get<T>(path: string, options?: RequestOptions) {
    return request<T>("GET", path, undefined, options);
  },
  post<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>("POST", path, body, options);
  },
  put<T>(path: string, body?: unknown, options?: RequestOptions) {
    return request<T>("PUT", path, body, options);
  },
};

export function setClientDefaultHeader(header: string, value: string) {
  defaultHeaders[header] = value;
}

export const setClientAxiosDefaultHeader = setClientDefaultHeader;
