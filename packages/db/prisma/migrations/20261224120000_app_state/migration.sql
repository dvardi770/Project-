-- What the servers remember between restarts (key -> JSON): which ring designs the practice store
-- last weighed, and how far the Nivoda feed sync got.

-- CreateTable
CREATE TABLE "app_state" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "app_state_pkey" PRIMARY KEY ("key")
);
