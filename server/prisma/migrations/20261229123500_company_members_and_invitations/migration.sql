-- CreateTable
CREATE TABLE "company_member" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_invitation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "invitedById" TEXT,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "usedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_invitation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "company_member_userId_key" ON "company_member"("userId");

-- CreateIndex
CREATE INDEX "company_member_companyId_idx" ON "company_member"("companyId");

-- CreateIndex
CREATE INDEX "company_invitation_companyId_email_idx" ON "company_invitation"("companyId", "email");

-- CreateIndex
CREATE INDEX "company_invitation_email_idx" ON "company_invitation"("email");

-- AddForeignKey
ALTER TABLE "company_member" ADD CONSTRAINT "company_member_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_member" ADD CONSTRAINT "company_member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_invitation" ADD CONSTRAINT "company_invitation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_invitation" ADD CONSTRAINT "company_invitation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_invitation" ADD CONSTRAINT "company_invitation_usedById_fkey" FOREIGN KEY ("usedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Normalize existing CUI values before deduplicating.
UPDATE "company"
SET "cui" = regexp_replace(upper(regexp_replace("cui", '\s+', '', 'g')), '^RO', '');

-- Reassign documents and files from duplicate companies to the earliest company for each CUI.
WITH ranked AS (
    SELECT
        "id",
        FIRST_VALUE("id") OVER (PARTITION BY "cui" ORDER BY "createdAt" ASC, "id" ASC) AS "canonicalId",
        ROW_NUMBER() OVER (PARTITION BY "cui" ORDER BY "createdAt" ASC, "id" ASC) AS "rn"
    FROM "company"
)
UPDATE "document" d
SET "companyId" = r."canonicalId"
FROM ranked r
WHERE d."companyId" = r."id" AND r."rn" > 1;

WITH ranked AS (
    SELECT
        "id",
        FIRST_VALUE("id") OVER (PARTITION BY "cui" ORDER BY "createdAt" ASC, "id" ASC) AS "canonicalId",
        ROW_NUMBER() OVER (PARTITION BY "cui" ORDER BY "createdAt" ASC, "id" ASC) AS "rn"
    FROM "company"
)
UPDATE "file" f
SET "companyId" = r."canonicalId"
FROM ranked r
WHERE f."companyId" = r."id" AND r."rn" > 1;

-- Backfill company_member: earliest owner per CUI becomes ADMIN, any duplicate owners become EMPLOYEE.
WITH ranked AS (
    SELECT
        "id",
        "ownerId",
        "createdAt",
        FIRST_VALUE("id") OVER (PARTITION BY "cui" ORDER BY "createdAt" ASC, "id" ASC) AS "canonicalId",
        ROW_NUMBER() OVER (PARTITION BY "cui" ORDER BY "createdAt" ASC, "id" ASC) AS "rn"
    FROM "company"
)
INSERT INTO "company_member" ("id", "companyId", "userId", "role", "createdAt")
SELECT
    'cm_' || r."id",
    r."canonicalId",
    r."ownerId",
    CASE WHEN r."rn" = 1 THEN 'ADMIN' ELSE 'EMPLOYEE' END,
    r."createdAt"
FROM ranked r;

-- Remove duplicate company rows now that their members, documents and files moved to the canonical company.
WITH ranked AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (PARTITION BY "cui" ORDER BY "createdAt" ASC, "id" ASC) AS "rn"
    FROM "company"
)
DELETE FROM "company"
WHERE "id" IN (SELECT "id" FROM ranked WHERE "rn" > 1);

-- DropForeignKey
ALTER TABLE "company" DROP CONSTRAINT "company_ownerId_fkey";

-- DropIndex
DROP INDEX "company_ownerId_key";

-- AlterTable
ALTER TABLE "company" DROP COLUMN "ownerId";

-- CreateIndex
CREATE UNIQUE INDEX "company_cui_key" ON "company"("cui");
