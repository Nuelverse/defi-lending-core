const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("HealthLogic Tests", function () {
  let healthLogic;

  beforeEach(async function () {
    const Harness = await ethers.getContractFactory("HealthLogicHarness");
    healthLogic = await Harness.deploy();
    await healthLogic.waitForDeployment();
  });

  it("should calculate collateral value correctly", async function () {
    const amount = ethers.parseEther("10");
    const price = ethers.parseUnits("2000", 18);

    const result = await healthLogic.getCollateralValue(amount, 18, price);

    expect(result).to.equal(ethers.parseUnits("20000", 18));
  });

  it("Should calculate debt value correctly", async function () {
    const amount = 1n;
    const price = ethers.parseUnits("1", 18);

    const result = await healthLogic.getDebtValue(amount, 6, price);
    expect(result).to.equal(ethers.parseUnits("1", 12));
  });

  it("Should calculate the borrow capacity correctly", async function () {
    const collateralValue = ethers.parseUnits("20000", 18);
    const ltv = ethers.parseUnits("0.8", 18); // 80%

    const result = await healthLogic.getBorrowCapacity(collateralValue, ltv);
    expect(result).to.equal(ethers.parseUnits("16000", 18));
  });

  it("Should calculate healthFactor correcty", async function () {
    const collateralValue = ethers.parseUnits("20000", 18);
    const lt = ethers.parseUnits("0.85", 18); // 80%
    const debtValue = ethers.parseEther("10000");

    const result = await healthLogic.getHealthFactor(
      collateralValue,
      lt,
      debtValue,
    );
    expect(result).to.equal(ethers.parseEther("1.7"));
  });

  it("Should calculate health factor correcty for an unhealthy position", async function () {
    const collateralValue = ethers.parseUnits("10000", 18);
    const lt = ethers.parseUnits("0.8", 18); // 80%
    const debtValue = ethers.parseEther("9000");

    const result = await healthLogic.getHealthFactor(
      collateralValue,
      lt,
      debtValue,
    );
    expect(result).to.equal(888888888888888888n);
  });

  it("Should calculate exactly 1.0 health factor correcty", async function () {
    const collateralValue = ethers.parseUnits("10000", 18);
    const lt = ethers.parseUnits("0.8", 18); // 80%
    const debtValue = ethers.parseEther("8000");

    const result = await healthLogic.getHealthFactor(
      collateralValue,
      lt,
      debtValue,
    );
    expect(result).to.equal(ethers.parseEther("1"));
  });

  it("Should return when debt value == 0", async function () {
    const collateralValue = ethers.parseUnits("10000", 18);
    const lt = ethers.parseUnits("0.8", 18); // 80%
    const debtValue = 0;

    const result = await healthLogic.getHealthFactor(
      collateralValue,
      lt,
      debtValue,
    );
    expect(result).to.equal(ethers.MaxUint256);
  });

  it("Should calculate borrow capacity when zero ltv", async function () {
    const collateralValue = ethers.parseUnits("20000", 18);
    const ltv = 0; //

    const result = await healthLogic.getBorrowCapacity(collateralValue, ltv);
    expect(result).to.equal(0);
  });

  it("Should calculate borrow capacity when 100% ltv", async function () {
    const collateralValue = ethers.parseUnits("20000", 18);
    const ltv = ethers.parseEther("1"); // 100%

    const result = await healthLogic.getBorrowCapacity(collateralValue, ltv);
    expect(result).to.equal(ethers.parseEther("20000"));
  });

  it("Should test getCollateralValue rounds down to 0", async function () {
    const result = await healthLogic.getCollateralValue(1, 6, 1);
    expect(result).to.equal(0);
  });

  it("Should test getDebtValue rounds up to 1", async function () {
    const result = await healthLogic.getDebtValue(1, 6, 1);
    expect(result).to.equal(1);
  });
});
