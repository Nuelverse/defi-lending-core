const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("LendingPool", function () {
  let lendingPool;
  let interestRateModel;
  let priceOracle;
  let fixedPointMath;
  let owner;
  let user1;
  let user2;
  let rusdc;
  let usdc;
  let weth;
  let wbtc;
  let mockWethFeed;
  let mockUsdcFeed;
  let mockBtcFeed;

  // Constants
  const INITIAL_USDC_BALANCE = ethers.parseUnits("100000", 6); // 100k USDC (6 decimals)
  const INITIAL_WETH_BALANCE = ethers.parseUnits("20000", 18); // 20k WETH (18 decimals)
  const WAD = ethers.parseEther("1"); // 1e18

  // Interest rate model parameters
  const baseRate = 0;
  const kink = ethers.parseEther("0.8"); // 80%
  const kinkRate = ethers.parseEther("0.04"); // 4%
  const maxRate = ethers.parseEther("0.79"); // 79%
  const reserveFactor = ethers.parseEther("0.1"); // 10%

  beforeEach(async function () {
    // Get signers
    [owner, user1, user2] = await ethers.getSigners();

    // Deploy FixedPointMath library
    const FixedPointMath = await ethers.getContractFactory("FixedPointMath");
    fixedPointMath = await FixedPointMath.deploy();
    await fixedPointMath.waitForDeployment();
    const fixedPointAddress = await fixedPointMath.getAddress();

    // Deploy mock USDC
    const MockERC20 = await ethers.getContractFactory("MockERC20");
    usdc = await MockERC20.deploy("USD Coin", "USDC", 6);
    await usdc.waitForDeployment();

    // Deploy mock WETH
    weth = await MockERC20.deploy("Wrapped Ether", "WETH", 18);
    await weth.waitForDeployment();

    // Deploy mock price feeds (WETH & USDC)
    const MockAggregator = await ethers.getContractFactory("MockAggregator");

    mockWethFeed = await MockAggregator.deploy(8, 200000000000n);
    await mockWethFeed.waitForDeployment();

    mockUsdcFeed = await MockAggregator.deploy(8, 100000000n);
    await mockUsdcFeed.waitForDeployment();

    // Deploy Price Oracle
    const PriceOracle = await ethers.getContractFactory("PriceOracle");
    priceOracle = await PriceOracle.deploy();
    await priceOracle.waitForDeployment();

    // register mock(WETH & USDC) price feeds
    await priceOracle.setPriceFeed(
      await weth.getAddress(),
      await mockWethFeed.getAddress(),
    );
    await priceOracle.setPriceFeed(
      await usdc.getAddress(),
      await mockUsdcFeed.getAddress(),
    );

    // Mint USDC and WETH to test users
    // await usdc.mint(user1.address, INITIAL_USDC_BALANCE);
    await usdc.mint(user2.address, INITIAL_USDC_BALANCE);

    await weth.mint(user1.address, INITIAL_WETH_BALANCE);
    await weth.mint(user2.address, INITIAL_WETH_BALANCE);

    // Deploy RUSDC (no constructor args now)
    const RUSDC = await ethers.getContractFactory("RUSDC");
    rusdc = await RUSDC.deploy();
    await rusdc.waitForDeployment();

    const rusdcAddress = await rusdc.getAddress();

    // Deploy InterestRateModel
    const InterestRateModel = await ethers.getContractFactory(
      "InterestRateModel",
      {
        libraries: {
          FixedPointMath: fixedPointAddress,
        },
      },
    );
    interestRateModel = await InterestRateModel.deploy(
      baseRate,
      kink,
      kinkRate,
      maxRate,
    );
    await interestRateModel.waitForDeployment();

    // Deploy LendingPool (without RUSDC address)
    const LendingPool = await ethers.getContractFactory("LendingPool", {
      libraries: {
        FixedPointMath: fixedPointAddress,
      },
    });
    lendingPool = await LendingPool.deploy(
      usdc,
      interestRateModel,
      priceOracle,
      reserveFactor,
      10, // min borrow 10 usdc
    );
    await lendingPool.waitForDeployment();

    // Wire them together using setters
    await rusdc.setPool(lendingPool);
    await lendingPool.setRUSDC(rusdcAddress);

    await weth.connect(user1).approve(lendingPool, INITIAL_WETH_BALANCE);
    await weth.connect(user2).approve(lendingPool, INITIAL_WETH_BALANCE);

    // config collateral
    const ltv = ethers.parseEther("0.8");
    const lt = ethers.parseEther("0.85");

    await lendingPool.setCollateralConfig(
      await weth.getAddress(),
      ltv,
      lt,
      true,
    );

    // user1 deposits 10 weth as collateral
    await lendingPool
      .connect(user1)
      .depositCollateral(await weth.getAddress(), ethers.parseEther("10"));

    // user2 supplies 20k usdc to the lendingPool
    await usdc
      .connect(user2)
      .approve(lendingPool, ethers.parseUnits("20000", 6));
    await lendingPool.connect(user2).supply(ethers.parseUnits("20000", 6));
  });

  it("should revert when borrowing without collateral", async function () {
    const borrowAmount = ethers.parseUnits("100", 6);

    // used user2 who only supplied usdc but never deposited collateral(weth)
    await expect(lendingPool.connect(user2).borrow(borrowAmount))
      .to.be.revertedWithCustomError(
        lendingPool,
        "InsufficientCollateralCapacity",
      )
      .withArgs(100000000000000000000n, 0);
  });

  it("should allow borrowing within collateral capacity", async function () {
    const borrowAmount = ethers.parseUnits("10000", 6);

    const initialUserBalance = await usdc.balanceOf(user1.address);
    const initialTotalBorrow = await lendingPool.getTotalBorrowBalance();

    await lendingPool.connect(user1).borrow(borrowAmount);

    const finalUserBalance = await usdc.balanceOf(user1.address);
    const finalDebt = await lendingPool.getBorrowBalanceOf(user1.address);
    const finalTotalBorrow = await lendingPool.getTotalBorrowBalance();

    expect(finalUserBalance).to.equal(initialUserBalance + borrowAmount);
    expect(finalDebt).to.equal(borrowAmount);
    expect(finalTotalBorrow).to.equal(initialTotalBorrow + borrowAmount);
  });

  it("should allow borrowing exactly at collateral capacity", async function () {
    // Borrow exactly 16,000 USDC.
    const borrowAmount = ethers.parseUnits("16000", 6);

    const initialUserBalance = await usdc.balanceOf(user1.address);

    await lendingPool.connect(user1).borrow(borrowAmount);

    const finalUserBalance = await usdc.balanceOf(user1.address);
    const finalDebt = await lendingPool.getBorrowBalanceOf(user1.address);

    // Assert the transaction succeeds.
    expect(finalUserBalance).to.equal(initialUserBalance + borrowAmount);
    expect(finalDebt).to.equal(borrowAmount);
  });

  it("should revert when borrowing above collateral capacity", async function () {
    // Attempt to borrow 16,000 USDC + 1 base unit.
    const borrowAmount = ethers.parseUnits("16000", 6) + 1n;

    await expect(lendingPool.connect(user1).borrow(borrowAmount))
      .to.be.revertedWithCustomError(
        lendingPool,
        "InsufficientCollateralCapacity",
      )
      .withArgs(16000000001000000000000n, 16000000000000000000000n);
    // Assert the borrower's debt remains unchanged.
    expect(await lendingPool.getBorrowBalanceOf(user1)).to.equal(0);
  });

  it("should revert when borrowing below minimum borrow amount", async function () {
    // Attempt to borrow 9.99 USDC.
    const borrowAmount = ethers.parseUnits("9.99", 6);

    await expect(
      lendingPool.connect(user1).borrow(borrowAmount),
    ).to.be.revertedWithCustomError(lendingPool, "BorrowTooSmall");

    // Assert the borrower's debt remains unchanged.
    expect(await lendingPool.getBorrowBalanceOf(user1)).to.equal(0);
  });

  it("should allow borrowing exactly the minimum borrow amount", async function () {
    // Borrow exactly 10 USDC.
    const borrowAmount = ethers.parseUnits("10", 6);

    const initialUserBalance = await usdc.balanceOf(user1.address);

    await lendingPool.connect(user1).borrow(borrowAmount);

    const finalUserBalance = await usdc.balanceOf(user1.address);
    const finalDebt = await lendingPool.getBorrowBalanceOf(user1.address);

    // Assert the transaction succeeds.
    expect(finalUserBalance).to.equal(initialUserBalance + borrowAmount);
    expect(finalDebt).to.equal(borrowAmount);
  });

  it("should revert when borrowing zero", async function () {
    await expect(
      lendingPool.connect(user1).borrow(0),
    ).to.be.revertedWithCustomError(lendingPool, "ZeroAmount");
  });

  it("should revert when pool has insufficient USDC liquidity", async function () {
    // user1 add another 10k weth to the deposited collateral
    await lendingPool
      .connect(user1)
      .depositCollateral(await weth.getAddress(), ethers.parseEther("10"));

    const borrowAmount = ethers.parseUnits("22000", 6);

    // Attempt to borrow more USDC than the pool holds(20k usdc). user1 now has 20k weth as deposited collateral
    await expect(
      lendingPool.connect(user1).borrow(borrowAmount),
    ).to.be.revertedWithCustomError(lendingPool, "InsufficientLiquidity");

    expect(await lendingPool.getBorrowBalanceOf(user1)).to.equal(0);
  });

  it("should revert when borrowing against disabled collateral", async function () {
    // Disable WETH collateral.
    const ltv = ethers.parseEther("0.8");
    const lt = ethers.parseEther("0.85");

    await lendingPool.setCollateralConfig(
      await weth.getAddress(),
      ltv,
      lt,
      false,
    );

    const borrowAmount = ethers.parseUnits("10000", 6);

    await expect(lendingPool.connect(user2).borrow(borrowAmount))
      .to.be.revertedWithCustomError(
        lendingPool,
        "InsufficientCollateralCapacity",
      )
      .withArgs(10000000000000000000000n, 0);
    expect(await lendingPool.getBorrowBalanceOf(user1)).to.equal(0);
  });
});
