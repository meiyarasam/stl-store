-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "paypalCaptureId" TEXT,
ADD COLUMN     "paypalOrderId" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "gateway" TEXT NOT NULL DEFAULT 'RAZORPAY',
ADD COLUMN     "paypalCaptureId" TEXT,
ADD COLUMN     "paypalOrderId" TEXT,
ALTER COLUMN "razorpayOrderId" DROP NOT NULL,
ALTER COLUMN "razorpayPaymentId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Order_paypalOrderId_key" ON "Order"("paypalOrderId");

-- CreateIndex
CREATE INDEX "Order_paypalOrderId_idx" ON "Order"("paypalOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_paypalCaptureId_key" ON "Payment"("paypalCaptureId");

-- CreateIndex
CREATE INDEX "Payment_paypalOrderId_idx" ON "Payment"("paypalOrderId");

-- CreateIndex
CREATE INDEX "Payment_paypalCaptureId_idx" ON "Payment"("paypalCaptureId");
