package com.demo.model;

import com.demo.common.Result;
import java.math.BigDecimal;
import java.util.List;

public class User extends BaseEntity {
    /** 用户名 */
    private String name;
    /** 状态 */
    private Status status;
    /** 余额 */
    private BigDecimal balance;
    /** 地址列表 */
    private List<Address> addresses;
}
