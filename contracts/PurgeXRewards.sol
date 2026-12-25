// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title PurgeXRewards
/// @notice Stake one token (a PRGX pool share, or PRGX itself) and earn PRGX.
/// Deploy one copy per pool. NOT AUDITED.
///
/// What the owner can do: add rewards, hand over ownership, and rescue unrelated
/// tokens sent here by mistake.
/// What the owner cannot do: touch stakes, take rewards back, slow down rewards that
/// are already running, or pause withdrawals.
/// Rewards are paid in before they are promised, so the contract cannot owe more than it holds.
contract PurgeXRewards is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MIN_DURATION = 7 days;
    uint256 public constant MAX_DURATION = 365 days;

    IERC20 public immutable stakingToken;
    IERC20 public immutable rewardsToken;

    uint256 public totalSupply; // total staked
    mapping(address => uint256) public balanceOf; // staked per person

    uint256 public rewardRate; // rewards per second
    uint256 public periodFinish;
    uint256 public lastUpdateTime;
    uint256 public rewardPerTokenStored; // scaled by 1e36
    mapping(address => uint256) public userRewardPerTokenPaid;
    mapping(address => uint256) public rewards;

    event Funded(uint256 amount, uint256 rewardRate, uint256 periodFinish);
    event Staked(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, uint256 amount);

    error ZeroAmount();
    error BadDuration();
    error WouldSlowRewards();
    error ProtectedToken();

    constructor(IERC20 stakingToken_, IERC20 rewardsToken_, address owner_) Ownable(owner_) {
        if (address(stakingToken_) == address(0) || address(rewardsToken_) == address(0)) revert ZeroAmount();
        stakingToken = stakingToken_;
        rewardsToken = rewardsToken_;
    }

    // ---------------------------------------------------------------- views

    function rewardPerToken() public view returns (uint256) {
        uint256 to = block.timestamp < periodFinish ? block.timestamp : periodFinish;
        if (totalSupply == 0 || to <= lastUpdateTime) return rewardPerTokenStored;
        return rewardPerTokenStored + ((to - lastUpdateTime) * rewardRate * 1e36) / totalSupply;
    }

    function earned(address user) public view returns (uint256) {
        return (balanceOf[user] * (rewardPerToken() - userRewardPerTokenPaid[user])) / 1e36 + rewards[user];
    }

    // ---------------------------------------------------------------- people

    function stake(uint256 amount) external nonReentrant {
        _update(msg.sender);
        uint256 before = stakingToken.balanceOf(address(this));
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        amount = stakingToken.balanceOf(address(this)) - before; // correct for tokens that tax transfers
        if (amount == 0) revert ZeroAmount();
        totalSupply += amount;
        balanceOf[msg.sender] += amount;
        emit Staked(msg.sender, amount);
    }

    /// @notice Always available. Does not depend on rewards being payable.
    function withdraw(uint256 amount) public nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _update(msg.sender);
        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
        stakingToken.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    function getReward() public nonReentrant {
        _update(msg.sender);
        uint256 amount = rewards[msg.sender];
        if (amount == 0) return;
        rewards[msg.sender] = 0;
        rewardsToken.safeTransfer(msg.sender, amount);
        emit RewardPaid(msg.sender, amount);
    }

    function exit() external {
        withdraw(balanceOf[msg.sender]);
        getReward();
    }

    // ---------------------------------------------------------------- owner

    /// @notice Pay in rewards and spread them, plus any still to be paid, over `duration`.
    function fund(uint256 amount, uint256 duration) external onlyOwner nonReentrant {
        if (duration < MIN_DURATION || duration > MAX_DURATION) revert BadDuration();
        _update(address(0));
        uint256 before = rewardsToken.balanceOf(address(this));
        rewardsToken.safeTransferFrom(msg.sender, address(this), amount);
        amount = rewardsToken.balanceOf(address(this)) - before;

        bool running = block.timestamp < periodFinish;
        uint256 left = running ? (periodFinish - block.timestamp) * rewardRate : 0;
        uint256 rate = (amount + left) / duration;
        if (rate == 0) revert ZeroAmount();
        if (running && rate < rewardRate) revert WouldSlowRewards();

        rewardRate = rate;
        lastUpdateTime = block.timestamp;
        periodFinish = block.timestamp + duration;
        emit Funded(amount, rate, periodFinish);
    }

    function rescue(IERC20 token, uint256 amount) external onlyOwner {
        if (token == stakingToken || token == rewardsToken) revert ProtectedToken();
        token.safeTransfer(owner(), amount);
    }

    // ---------------------------------------------------------------- internal

    function _update(address user) private {
        rewardPerTokenStored = rewardPerToken();
        if (totalSupply == 0) {
            // Nobody is staked, so hold the clock: unpaid time moves to the end.
            if (periodFinish > lastUpdateTime) periodFinish = block.timestamp + (periodFinish - lastUpdateTime);
            lastUpdateTime = block.timestamp;
        } else {
            uint256 to = block.timestamp < periodFinish ? block.timestamp : periodFinish;
            if (to > lastUpdateTime) lastUpdateTime = to;
        }
        if (user != address(0)) {
            rewards[user] = earned(user);
            userRewardPerTokenPaid[user] = rewardPerTokenStored;
        }
    }
}
