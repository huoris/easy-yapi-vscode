package com.demo.model;

import io.swagger.annotations.ApiModelProperty;
import java.math.BigDecimal;

public class OrderItem {
    /** 商品名称 */
    @ApiModelProperty(value = "商品名称", required = true)
    private String productName;
    /** 商品单价 */
    @ApiModelProperty(value = "商品单价", example = "9.9")
    private BigDecimal price;
    /** 购买数量 */
    private Integer quantity;
}
