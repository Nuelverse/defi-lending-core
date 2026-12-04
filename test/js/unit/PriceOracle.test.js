const { expect } = require("chai");
const { ethers } = require("hardhat");

// Test feed registration, missing feeds, zero addresses,
// invalid prices, decimal normalization and invalid feed configurations.

describe("Price Oracle Tests", function () {
  let priceOracle;
  let owner;
  let weth;
  let priceFeed;
  let mockAggregator;

  beforeEach(async function () {
    [owner, weth] = await ethers.getSigners();

    const PriceOracle = await ethers.getContractFactory("PriceOracle");
    priceOracle = await PriceOracle.deploy();
    await priceOracle.waitForDeployment();

    // Deploy Mock Aggregator
    const MockAggregator = await ethers.getContractFactory("MockAggregator");
    mockAggregator = await MockAggregator.deploy(8, 200000000000n);
    await mockAggregator.waitForDeployment();
  });

  it("should set price feed", async function () {
    priceFeed = await mockAggregator.getAddress();
    await priceOracle.setPriceFeed(weth.address, priceFeed);
    expect(await priceOracle.priceFeeds(weth.address)).to.equal(priceFeed);
  });

  it("should return correct values on getPrice()", async function () {
    priceFeed = await mockAggregator.getAddress();
    await priceOracle.setPriceFeed(weth.address, priceFeed);

    expect(await priceOracle.getPrice(weth.address)).to.equal(
      ethers.parseUnits("2000", 18),
    );
  });

  it("Should revert when feed doesn't exist", async function () {
    await expect(
      priceOracle.getPrice(weth.address),
    ).to.be.revertedWithCustomError(priceOracle, "PriceFeedNotFound");
  });

  it("should revert when price is zero", async function () {
    await mockAggregator.setAnswer(0);

    await priceOracle.setPriceFeed(
      weth.address,
      await mockAggregator.getAddress(),
    );

    await expect(
      priceOracle.getPrice(weth.address),
    ).to.be.revertedWithCustomError(priceOracle, "InvalidPrice");
  });

  it("should revert when price is negative", async function () {
    await mockAggregator.setAnswer(-100);

    await priceOracle.setPriceFeed(
      weth.address,
      await mockAggregator.getAddress(),
    );

    await expect(
      priceOracle.getPrice(weth.address),
    ).to.be.revertedWithCustomError(priceOracle, "InvalidPrice");
  });
});
