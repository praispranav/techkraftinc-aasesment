# Architecture

Image copies of these diagrams are in [`architecture/`](architecture/).

## 1. What runs today

```mermaid
flowchart LR
  B["Browser<br/>React + TypeScript"]
  subgraph compose["docker compose"]
    W["web: nginx :3000<br/>static files, /api proxy"]
    subgraph api["api: Node.js + TypeScript"]
      M["middleware<br/>rate limit, login header,<br/>validation, idempotency,<br/>waiting room"]
      S["modules<br/>auth, tickets, orders, health"]
      M --> S
    end
    D[("db: PostgreSQL<br/>one row per ticket")]
  end
  B -->|"HTTP, seat map polled every 3 s"| W
  W --> M
  S -->|"SQL transactions"| D
```

Payment is simulated inside the API.

## 2. Database

```mermaid
erDiagram
  orders ||--o{ order_items : contains
  tickets ||--o{ order_items : "listed in"
  orders |o--o{ tickets : "currently owns"
  tickets ||--o{ hold_attempts : counts
  orders {
    uuid id PK
    text user_id "one active order per user"
    text status
    boolean held
    jsonb request
    timestamptz expires_at
  }
  tickets {
    int id PK
    text tier
    text row_label
    text status
    uuid order_id FK
    timestamptz hold_expires_at
  }
  order_items {
    uuid order_id PK
    int ticket_id PK
  }
  hold_attempts {
    text user_id PK
    int ticket_id PK
    int attempts
  }
  idempotency_keys {
    text user_id PK
    text key PK
    jsonb response_body
  }
```

## 3. At scale (design only, not built)

```mermaid
flowchart TB
  U["Buyers worldwide"] --> E["CDN, firewall, waiting room"]
  E --> L["Load balancer<br/>(yellow box: primary region)"]
  subgraph r1[" "]
    L --> A1["API, zone A"]
    L --> A2["API, zone B"]
    L --> A3["API, zone C"]
    A1 & A2 & A3 --> C[("Redis<br/>availability cache only")]
    A1 & A2 & A3 --> P["PgBouncer"]
    P --> DB[("Postgres primary")]
    DB -->|"synchronous"| SB[("Standby, another zone")]
  end
  DB -->|"asynchronous"| RR[("Replica, second region<br/>disaster recovery")]
```

Only the primary decides who owns a ticket. See "Scale and availability" in the
[README](../README.md) for the reasoning.
