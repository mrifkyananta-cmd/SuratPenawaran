ALTER TABLE "LibraryDocument" ADD COLUMN "systemManaged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LibraryDocument" ADD COLUMN "searchText" TEXT NOT NULL DEFAULT '';
