-- Additive migration: existing data is preserved.
-- Existing quotations/invoices default to OUT, existing purchase orders default to IN
-- (the app previously only recorded POs received from customers).

-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN "direction" TEXT NOT NULL DEFAULT 'OUT';
ALTER TABLE "PurchaseOrder" ADD COLUMN "direction" TEXT NOT NULL DEFAULT 'IN';
ALTER TABLE "Invoice" ADD COLUMN "direction" TEXT NOT NULL DEFAULT 'OUT';

-- CreateTable
CREATE TABLE "DocumentSequence" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentSequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "entityNumber" TEXT,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "changes" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Party" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "taxId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Party_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceItem" (
    "id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'pcs',
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryDocument" (
    "id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "direction" TEXT,
    "title" TEXT NOT NULL,
    "number" TEXT,
    "partyName" TEXT NOT NULL DEFAULT '',
    "documentDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'Aktif',
    "notes" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "confidential" BOOLEAN NOT NULL DEFAULT false,
    "originalName" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "retainUntil" TIMESTAMP(3),
    "uploadedBy" TEXT,
    "quotationId" TEXT,
    "purchaseOrderId" TEXT,
    "invoiceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentSequence_key_key" ON "DocumentSequence"("key");
CREATE INDEX "AuditLog_entityType_entityId_createdAt_idx" ON "AuditLog"("entityType", "entityId", "createdAt");
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");
CREATE INDEX "Party_name_idx" ON "Party"("name");
CREATE UNIQUE INDEX "Party_type_name_key" ON "Party"("type", "name");
CREATE UNIQUE INDEX "PriceItem_description_key" ON "PriceItem"("description");
CREATE UNIQUE INDEX "LibraryDocument_filename_key" ON "LibraryDocument"("filename");
CREATE INDEX "LibraryDocument_category_documentDate_idx" ON "LibraryDocument"("category", "documentDate");
CREATE INDEX "LibraryDocument_partyName_idx" ON "LibraryDocument"("partyName");
CREATE INDEX "LibraryDocument_quotationId_idx" ON "LibraryDocument"("quotationId");
CREATE INDEX "LibraryDocument_purchaseOrderId_idx" ON "LibraryDocument"("purchaseOrderId");
CREATE INDEX "LibraryDocument_invoiceId_idx" ON "LibraryDocument"("invoiceId");
