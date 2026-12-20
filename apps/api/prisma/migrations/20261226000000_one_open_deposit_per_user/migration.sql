-- One open (PENDING/PROCESSING) deposit per user, enforced atomically.
-- The app-level check in initiateDeposit raced under concurrent requests.
CREATE UNIQUE INDEX deposits_one_open_per_user ON "deposits" ("user_id")
  WHERE "status" IN ('PENDING', 'PROCESSING');
